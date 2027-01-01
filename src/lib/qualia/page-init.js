// Page bootstrap for /qualia. Lives outside the .astro file so Astro/Vite
// resolves the ESM import graph correctly — inline <script type="module"> in
// .astro pages is served verbatim and would 404 on the relative paths.

import { createMesh, canonQualeId, migrateQualeIds } from './registry.js';
import { createCore }    from './core.js';
import { initEntangleUI } from './entangle-ui.js';
import { createAudio }   from './audio.js';
import { createPose }    from './pose.js';
import { createDualCam, DUAL_LAYOUT_LABELS, ZOOM_MIN_BLEND as DUAL_ZOOM_MIN_BLEND } from './dual-cam.js';
import { createHornsDetector, findHornsHand, hornsAnchor, DEFAULT_HORNS_SENSITIVITY } from './horns.js';
import { createHatRuntime, HAT_DEFAULTS } from './hat-runtime.js';
import { createOverlay } from './overlay.js';
import { createCamWalk, CAM_WALK_DEFAULTS } from './cam-walk.js';
import { createLogoMark, LOGO_MARK_DEFAULTS } from './logo-mark.js';
import { decay } from './field.js';
import { wirePicker, getStoredDeviceId, storeDeviceId } from './devices.js';
import {
  AUDIO_PRESETS, makeSettingsStore,
  loadFxParams, saveFxParams, flushFxParams, loadFxModWeights, saveFxModWeights,
} from './presets.js';
import * as qualem from './qualem.js';
import * as gdrive from './gdrive.js';
import { zipStore, unzip } from './zip.js';
import { encodeWav, decodeWav } from './wav.js';
import { parseMetadata as parseStrudelMeta, setMetadata as setStrudelMeta } from './patterns.js';
import { buildAudioPanel } from './ui.js';
import { createStrudelHydra } from './strudel-hydra.js';
import { installCodeApi } from './code-api.js';
import { createFader } from './fade.js';
import { createEcho, fmtVal } from './echo.js';
import { wrapTetherDeps } from './tether-echo.js';
import { filterFunctions, groupByCategory, STRUDEL_FUNCTIONS } from './strudel-reference.js';
import { groupSounds, filterGroups, SOUND_VIEWS } from './sound-groups.js';
import { COLLECTIONS, GENRES, GENRE_DESCS, getActiveCollectionId, onActiveCollectionChange } from './samples-manifest.js';
import { createSequencer } from './sequencer.js';
import { createLooper } from './looper.js';
import { createVocoder } from './vocoder.js';
import { createModem } from './modem.js';
import { createAudioFilePlayer } from './audio-file.js';
import { createAppCapture } from './app-capture.js';
import { createStreamRing } from './stream-ring.js';
import { createPerfHealth } from './perf-health.js';
import { traceWave, idleTrace, computePeaks } from './scope-draw.js';
import { createStemRecorder } from './stem-recorder.js';
import { makeDraggablePanel, resetAllPanelPositions } from './panel-pos.js';
import { getBool, setBool } from './prefs.js';
import { createMixer } from './mixer.js';
import { createHarmonizer } from './harmonizer.js';
import { createCursorFx } from './cursor-fx.js';
import { CRAWLER_DEFAULTS } from './crawler.js';
import { createCodeFootholds } from './crawler-code.js';
import { VOXEL_DEFAULTS } from './post-voxel.js';
import { createChron } from './chron.js';
import { getTheme, readKnobs, onThemeChange, cycleTheme } from './theme.js';
import { initQRInterject } from './qr-interject.js';
import { initSyncUI } from './sync-ui.js';
import { createRecorder } from './recorder.js';
import { createObsClient, loadObsConfig, saveObsConfig, displayPixelSize,
         fitReport, aspectLabel, obsUrlProblem } from './obs.js';
import { loadExcluded as loadCycleExcluded, saveExcluded as saveCycleExcluded, isInCycle } from './cycle-pool.js';
import {
  loadExcludedFor as loadPhaseExcludedFor,
  saveExcludedFor as savePhaseExcludedFor,
  loadExcludedMap as loadPhaseExcludedMap,
  saveExcludedMap as savePhaseExcludedMap,
  includedStepIndices as phaseIncludedIndices,
  stepLabel as phaseStepLabel,
} from './phase-pool.js';
import { lmToCanvas, canvasToLm, bindVideoElement, getRotation, setRotation, cycleRotation, getMirror, setMirror, toggleMirror, setActiveCamera } from './video.js';
import nullQuale       from './fx/null.js';
import chladni         from './fx/chladni.js';
import singularityLens from './fx/singularity-lens.js';
import neuralField     from './fx/neural-field.js';
import gargantua       from './fx/gargantua.js';
import voidstarLogo    from './fx/voidstar-logo.js';
import fractal         from './fx/fractal.js';
import maths           from './fx/maths.js';
import spectrum        from './fx/spectrum.js';
import vintageAnalog   from './fx/vintage-analog.js';
import synthwave       from './fx/synthwave.js';
import telemetry       from './fx/telemetry.js';
import camera          from './fx/camera.js';
import nullPortal      from './fx/null-portal.js';
import darkSpace       from './fx/dark-space.js';
import code, { preloadCodeSource } from './fx/code.js';
import { SMOOTH_DEFAULT, SMOOTH_MAX, clampSmoothing } from './pose-smooth.js';
import anomaly         from './fx/anomaly.js';
import atomicOrbital   from './fx/atomic-orbital.js';
import galaxy          from './fx/galaxy.js';
import antireductionism from './fx/antireductionism.js';
import detector       from './fx/detector.js';
import ghostMachine   from './fx/ghost-machine.js';
import ramblinVisioneer from './fx/ramblin-visioneer.js';
import linerNotes     from './fx/liner-notes.js';
import textQuale      from './fx/text.js';
import nightcall      from './fx/nightcall.js';
import chaos          from './fx/chaos.js';
import video          from './fx/video.js';
import arcade         from './fx/arcade.js';
import gear           from './fx/gear.js';
import fire           from './fx/fire.js';
import wake           from './fx/wake.js';
import iconism        from './fx/iconism.js';
import conway         from './fx/conway.js';
import noMansLand     from './fx/no-mans-land-2.js';
import scanQuale      from './fx/scan.js';
import friston        from './fx/friston.js';
import innerSpeech    from './fx/inner-speech.js';
import thread         from './fx/thread.js';
import deathLogo      from './fx/death-logo.js';
import mahakala       from './fx/mahakala.js';
import guardian       from './fx/guardian.js';
import shade, { addFragmentToLibrary, setShadeEcho } from './fx/shade.js';

// Auto-phase: walks modes/presets WITHIN the active qfx (one quale's
// internal phases — palettes, modes, etc.). The qfx declares the steps via
// QFXModule.autoPhase.steps; the topbar `phase` button drives them. Each
// click advances through PHASE_PERIODS (0 = off). Styles (see phaseNext):
//   sequential — walk the enabled phase steps in authored order.
//   palettes   — hold the mode/structure, cycle only the colour palette
//                (falls back to sequential on quales with no palette axis).
//   random     — random phase × random palette each tick.
// Glitch overlays (ascii / mosh / edge) are NOT driven by phase styles — a
// glitch you turn on stays on.
const PHASE_PERIODS = [0, 5, 10, 15];          // seconds
const AUTO_PHASE_STYLES = ['sequential', 'palettes', 'random'];
// Auto-cycle: swaps the active qfx ITSELF on a longer timer. Independent of
// auto-phase — the two can run together (a single qfx phases through its
// modes, then cycle picks the next quale and the new one starts phasing).
const CYCLE_PERIODS = [0, 5, 15, 30, 45];       // seconds
// 'progressive' ramps the dwell from the chosen period (the slow start, e.g.
// 30s) down to PROGRESSIVE_END_SEC (~5s) across a configurable set length, so
// the show accelerates as it builds. The period dropdown is still the on/off +
// the starting dwell; sequential/random pick the NEXT quale each swap.
const AUTO_CYCLE_STYLES = ['sequential', 'random', 'progressive'];
// Set-length options (minutes) for the progressive ramp, and the fast dwell it
// converges to. After the set length elapses the cadence just holds at the end.
const CYCLE_SET_MINUTES = [10, 20, 30, 45, 60, 90];
const PROGRESSIVE_END_SEC = 5;
// Scene transitions: how a switch between two looks is bridged. Applies to
// EVERY scene change — auto-phase steps, auto-cycle swaps, manual quale
// switches, swipes, and qualem recalls — via core.beginTransition().
//   cut      — instant (legacy behaviour, no freeze-frame)
//   dissolve — additive crossfade: the outgoing look fades over the incoming
//   wipe     — the outgoing look is erased left-to-right to reveal the incoming
const TRANSITION_STYLES  = ['cut', 'dissolve', 'wipe'];
const TRANSITION_MS_OPTS = [300, 600, 1200, 1800, 2500];    // ms
// "Glitch" post-process modes (shared by ascii / mosh / edge / stitch). The
// button cycles through these:
//   off:  glitch disabled (always)
//   on:   glitch enabled (always)
//   blip: brief flash on hard kicks, auto-clears after BLIP_DURATION_MS
//   flip: toggles glitch state on each hard kick (persists between hits)
// When several glitches are in blip/flip mode, hard kicks rotate through
// them round-robin — two blips alternate, three cycle, etc. A flip always
// returns to the DEFAULT look on the following kick before the rotation
// moves on (default → flip1 → default → flip2 → default → …). The default is
// the glitch set to 'on' if there is one, otherwise the unprocessed view.
// Glitches are independent of the auto-phase styles — whatever mode you set
// here stays put while phases/palettes rotate.
// Audio source modes. The button cycles through these:
//   off:     no streams feed analysis (mic stopped, strudel ignored)
//   mic:     mic only — strudel ignored even while playing
//   strudel: strudel only — mic stopped (avoids speaker→mic echo doubling)
//   mix:     mic + strudel both feed (user opts in; pick this when the
//            mic is on a clean line — guitar interface, etc — so there's
//            no acoustic feedback path back from speakers)
// Audio source mode selector — four real-world states:
//   off → no reactivity
//   mic → the audio-panel mic only (its own device) — the quick "grab
//          whatever's on the mic" case, separate from the rig
//   mix → rig (signal + looper) + strudel + sequencer + vocoder. The rig's
//          processed signal is mixed in like any engine, so the full produced
//          mix drives the visualizers AND the recording. The normal rig mode.
//   all → both: the audio-panel mic + everything in mix
// Older multi-state values (strudel, sequencer alone) get remapped on
// load — see the audioMode restore block below.
const AUDIO_MODES   = ['off', 'mic', 'mix', 'all'];
const GLITCH_MODES  = ['off', 'on', 'blip', 'flip'];
const GLITCH_KEYS   = ['ascii', 'mosh', 'edge', 'stitch', 'voxel', 'negative'];
const BLIP_DURATION_MS = 280;
// Hard-kick detector — tuned for "occasional flare on sub hits", not every
// kick or snare. Multiple gates must all pass for a fire:
//   - rising-edge beat pulse above a strict threshold
//   - bass band above an absolute floor (rejects normal-volume kicks)
//   - bass band ≥ a fraction of recent rolling peak (only the loudest
//     kicks of the recent stretch — peak decays so quiet sections
//     re-calibrate)
//   - bass dominates mids/highs (rejects snares + full-spectrum metal hits)
//   - cooldown since last fire (turns it into "occasional flare", not a
//     stutter on every sub-loaded beat)
const HARD_KICK_PULSE_THRESH = 0.95;     // rising-edge pulse minimum
const HARD_KICK_WINDOW_MS    = 120;      // gates read the bass PEAK this long after the onset
const HARD_KICK_PEAK_HALF_S  = 6;        // rolling-peak half-life (seconds)
// The tunable gates — `qualia.audio.kick({...})`, persisted with the page
// settings. The level gate is RELATIVE (ratio × the recent loudest kick), so
// it follows the mix and the gain; `floor` is only a silence guard. An
// absolute floor (it was 0.70 on the onset frame) silently stopped firing
// whenever a mix sat a little quieter — a lpf'd kick under a bass line.
//   floor     — bass minimum at the kick's peak (0–1, silence guard)
//   ratio     — kick peak ≥ ratio × recent rolling peak (lower = more kicks)
//   dominance — bass ≥ dominance × max(mids, highs) (rejects snares/crashes)
//   cooldown  — ms between fires (the "occasional" part)
const HARD_KICK_DEFAULTS = { floor: 0.30, ratio: 0.88, dominance: 1.15, cooldown: 10000 };
const HARD_KICK_LIMITS = {
  floor: [0, 1], ratio: [0.5, 1], dominance: [0.5, 4], cooldown: [250, 60000],
};

export function initQualiaPage() {
  // Carry state saved under retired quale ids over before anything reads it.
  migrateQualeIds();
  // ── Registry ──────────────────────────────────────────────────────────────
  const mesh = createMesh();
  // Registration order drives the fx-select dropdown order AND the new-user
  // default (mesh.ids()[0] — see initialFx in boot). Null leads both: the
  // blank quale is what shows when nothing else has been specified.
  // Null first, then the source/utility quales (camera, video, telemetry,
  // spectrum), then the main acts.
  mesh.register(nullQuale);
  mesh.register(camera);
  mesh.register(video);
  mesh.register(telemetry);
  mesh.register(spectrum);
  mesh.register(chladni);
  mesh.register(singularityLens);
  mesh.register(gargantua);
  mesh.register(voidstarLogo);
  mesh.register(neuralField);
  mesh.register(fractal);
  mesh.register(maths);
  mesh.register(vintageAnalog);
  mesh.register(synthwave);
  mesh.register(nullPortal);
  mesh.register(darkSpace);
  mesh.register(code);
  mesh.register(anomaly);
  mesh.register(atomicOrbital);
  mesh.register(galaxy);
  mesh.register(antireductionism);
  mesh.register(detector);
  mesh.register(ghostMachine);
  mesh.register(ramblinVisioneer);
  mesh.register(linerNotes);
  mesh.register(textQuale);
  mesh.register(nightcall);
  mesh.register(chaos);
  mesh.register(arcade);
  mesh.register(gear);
  mesh.register(fire);
  mesh.register(wake);
  mesh.register(iconism);
  mesh.register(conway);
  mesh.register(friston);
  mesh.register(noMansLand);
  mesh.register(scanQuale);
  mesh.register(innerSpeech);
  mesh.register(thread);
  mesh.register(deathLogo);
  mesh.register(mahakala);
  mesh.register(guardian);
  mesh.register(shade);

  // ── Topbar refs ───────────────────────────────────────────────────────────
  const topbarEl   = document.getElementById('topbar');
  const fxSelect   = document.getElementById('fx-select');
  const micSelect  = document.getElementById('mic-select');
  const camSelect  = document.getElementById('cam-select');
  const btnAudio   = document.getElementById('btn-audio');
  const btnPause   = document.getElementById('btn-pause');
  const btnZen     = document.getElementById('btn-zen');
  const btnFullscreen = document.getElementById('btn-fullscreen');
  const btnBlackout    = document.getElementById('btn-blackout');
  const blackoutOverlay = document.getElementById('blackout-overlay');
  const btnRecord  = document.getElementById('btn-record');
  const btnRecordMode = document.getElementById('btn-record-mode');
  const btnCamera  = document.getElementById('btn-camera');
  const btnCamRotate = document.getElementById('btn-cam-rotate');
  const btnCamMirror = document.getElementById('btn-cam-mirror');
  const poseSelect = document.getElementById('pose-source');
  const posesSelect = document.getElementById('pose-max');
  const btnSkel    = document.getElementById('btn-skeleton');
  const btnSparks  = document.getElementById('btn-sparks');
  const btnAura    = document.getElementById('btn-aura');
  const btnNightcall = document.getElementById('btn-nightcall');
  const btnHands   = document.getElementById('btn-hands');
  const btnHorns   = document.getElementById('btn-horns');
  const btnRipples = document.getElementById('btn-ripples');
  const btnDuoRings  = document.getElementById('btn-duo-rings');
  const btnDuoStrips = document.getElementById('btn-duo-strips');
  const btnCrawler = document.getElementById('btn-crawler');
  const btnAscii   = document.getElementById('btn-ascii');
  const btnMosh    = document.getElementById('btn-mosh');
  const btnEdge    = document.getElementById('btn-edge');
  const btnStitch  = document.getElementById('btn-stitch');
  const btnVoxel   = document.getElementById('btn-voxel');
  const btnNegative = document.getElementById('btn-negative');
  const btnWalk    = document.getElementById('btn-walk');
  const btnLogo    = document.getElementById('btn-logo');
  const btnPhase   = document.getElementById('btn-phase');
  const phaseStyleSelect = document.getElementById('phase-style');
  const btnCycle   = document.getElementById('btn-cycle');
  const cycleStyleSelect = document.getElementById('cycle-style');
  const transStyleSelect = document.getElementById('transition-style');
  const transMsSelect    = document.getElementById('transition-ms');
  const zenHandle  = document.getElementById('zen-handle');
  const overlayUI  = document.getElementById('status-overlay');
  const startBtn   = document.getElementById('start-btn');
  const startSilentBtn = document.getElementById('start-silent-btn');
  const audioCard  = document.getElementById('audio-card');
  const deckPanel  = document.getElementById('deck-panel');
  const videoEl    = document.getElementById('video');
  const fxResetBtn = document.getElementById('btn-fx-reset');
  const host       = document.getElementById('qualia-host');
  const fxParamsEl = document.getElementById('fx-params');
  const poseCard   = document.getElementById('pose-card');
  const cameraCard = document.getElementById('camera-card');
  const camFlipBtn = document.getElementById('btn-cam-flip');
  const camFacingVal = document.getElementById('cam-facing-val');
  const camZoomRow = document.querySelector('[data-qp="cam-zoom"]');
  const camZoomInput = camZoomRow?.querySelector('input[type=range]');
  const camZoomVal   = camZoomRow?.querySelector('.qp-val');
  const camZoomNoneRow = document.getElementById('cam-zoom-unsupported');
  const chronHudEl   = document.getElementById('chron-hud');
  const chronPulseEl = document.getElementById('chron-pulse');
  const chronCard    = document.getElementById('chron-card');

  // ── Core wiring ───────────────────────────────────────────────────────────
  const audio = createAudio();
  const pose  = createPose();
  bindVideoElement(videoEl);

  // Metal horns 🤘 state — declared up here (before the settings store
  // closes over it); restore + wiring live further down with the other
  // pose-menu toggles. `sound` names a registered Strudel sound to one-shot
  // on detection ('' = silent); `logoMs` is the void* logo flash length
  // (0 = no flash).
  // logoAt: 'hand' pops the logo out of the throwing hand and glides it away
  // from the arm; 'mark' flashes it at its usual placement (the old look).
  // Trigger gates (anti-phantom): `sensitivity` 0 strict … 1 loose (finger
  // shape + minimum hand confidence, see horns.js); `holdMs` how long the
  // horn must be held; `needsBody` ignores hands unless pose is tracking a
  // person (an empty room can't throw horns). Detection also sleeps while
  // the page is paused.
  const HORNS_DEFAULTS = { sound: 'voidstar', logoMs: 3000, eyesMs: 3000, logoAt: 'hand',
    sensitivity: DEFAULT_HORNS_SENSITIVITY, holdMs: 500, needsBody: true };
  const HORNS_LIMITS = { sensitivity: [0, 1], holdMs: [0, 3000] };
  // Hard-kick gates (detector far below) — up here so settings can persist it.
  const hardKickConfig = { ...HARD_KICK_DEFAULTS };
  function patchHardKickConfig(c) {
    if (!c || typeof c !== 'object') return;
    for (const [k, [lo, hi]] of Object.entries(HARD_KICK_LIMITS)) {
      const v = Number(c[k]);
      if (k in c && Number.isFinite(v)) hardKickConfig[k] = Math.min(hi, Math.max(lo, v));
    }
  }
  let hornsOn = false;
  // Hat tracking runtime (hat-runtime.js) — created with the pose wiring
  // further down; declared here so the settings snapshot can close over it.
  let hatRt = null;
  const hornsConfig = { ...HORNS_DEFAULTS };
  const hornsDetector = createHornsDetector({ sensitivity: HORNS_DEFAULTS.sensitivity, holdMs: HORNS_DEFAULTS.holdMs });
  // Merge a (partial) horns config, clamping the numeric gates, and push the
  // gates into the detector. Shared by settings restore + qualia.horns.config.
  function patchHornsConfig(c) {
    if (!c || typeof c !== 'object') return;
    for (const [k, v] of Object.entries(c)) {
      if (k in HORNS_LIMITS) {
        const n = Number(v), [lo, hi] = HORNS_LIMITS[k];
        if (Number.isFinite(n)) hornsConfig[k] = Math.min(hi, Math.max(lo, n));
      } else if (k === 'needsBody') hornsConfig.needsBody = v !== false;
      else hornsConfig[k] = v;
    }
    hornsDetector.configure({ sensitivity: hornsConfig.sensitivity, holdMs: hornsConfig.holdMs });
  }
  // Nightcall-flash bookkeeping — declared up here because the settings
  // snapshot (which closes over it via nightcallUserOn) can run during
  // early restore, long before the horns wiring below.
  let hornsEyesTimer = 0;
  let hornsEyesOwned = false;
  let hornsEyesWriting = false; // reentry gate for the setOption ownership wrap

  let camSizeIdx = 0;
  let camUnderOpacity = 1;   // camera opacity in size 'under' (see setCamSize)
  // ── Split-screen state ────────────────────────────────────────────────────
  // splitMode: 'off' | 'vertical' | 'horizontal' | 'vertical-swap' |
  // 'horizontal-swap'. The plain modes put the camera on the right / below;
  // the *-swap variants flip it to the left / above (fx panel hugs the far
  // edge). splitRatio is the fx panel's fraction of the split axis. Declared
  // HERE (before createOverlay above runs its first applyDpr) so the hoisted
  // getStageRect() can read them without a temporal-dead-zone error; restored
  // from settings further down.
  const SPLIT_MODES = ['off', 'vertical', 'vertical-swap', 'horizontal', 'horizontal-swap'];
  const SPLIT_ALIAS_IN  = { right: 'vertical', left: 'vertical-swap', below: 'horizontal', above: 'horizontal-swap', false: 'off', 0: 'off' };
  const SPLIT_ALIAS_OUT = { vertical: 'right', 'vertical-swap': 'left', horizontal: 'below', 'horizontal-swap': 'above' };
  const SPLIT_MIN = 0.18, SPLIT_MAX = 0.82;
  const isVerticalSplit   = (m) => m === 'vertical'   || m === 'vertical-swap';
  const isHorizontalSplit = (m) => m === 'horizontal' || m === 'horizontal-swap';
  const isSwappedSplit    = (m) => m === 'vertical-swap' || m === 'horizontal-swap';
  let splitMode = 'off';
  let splitRatio = 0.5;
  /** Stage rect (CSS px) the fx canvas + overlay occupy — full viewport, or
   *  one half in split mode. Mirrors the --viz-* CSS so the overlay's backing
   *  buffer lines up with the fx panel (including the swapped offset). */
  function getStageRect() {
    const vw = window.innerWidth, vh = window.innerHeight;
    const swapped = isSwappedSplit(splitMode);
    if (isVerticalSplit(splitMode)) {
      const w = Math.round(vw * splitRatio);
      return { left: swapped ? vw - w : 0, top: 0, width: w, height: vh };
    }
    if (isHorizontalSplit(splitMode)) {
      const h = Math.round(vh * splitRatio);
      return { left: 0, top: swapped ? vh - h : 0, width: vw, height: h };
    }
    return { left: 0, top: 0, width: vw, height: vh };
  }

  // Camera zoom (hardware track-level zoom, gated by capability detection).
  // Persisted across reloads; reapplied after each camera open/flip.
  let lastZoomValue = 1.0;
  // Hardware camera adjustments beyond zoom (exposure / shutter / iso / …),
  // by capability name. Persisted and re-applied after each camera open/flip
  // — a dark venue's exposure setup survives a reload. Torch is deliberately
  // NOT persisted (a lamp lighting itself on page load is a surprise, not a
  // restore). Declared up here: the settings snapshot closes over it and can
  // run during early restore.
  const lastCamAdjust = {};
  // Dark-stage mode — one switch that hardens tracking for low light (longer
  // linger, heavier smoothing, slower detect rate, auto low-light boost).
  // darkStagePrev holds the values to restore on toggle-off; both persist so
  // a reload mid-set keeps the mode AND the way back out of it.
  let darkStageOn = false;
  let darkStagePrev = null;
  // Custom drag offset for the video preview (px from default bottom-right
  // anchor — positive values move it up/left). Persisted so a placement
  // chosen on the user's main rig sticks across sessions.
  let videoOffset = { dx: 0, dy: 0 };

  // Haptic feedback for touch interactions. The Vibration API is best-effort:
  // Android Chrome honors it, iOS Safari ignores it, desktop browsers usually
  // ignore it. Wrapped so we don't sprinkle navigator?.vibrate?.() everywhere.
  // Respect prefers-reduced-motion as a coarse "don't tickle me" signal.
  const REDUCED_MOTION = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  function hapticPulse(ms = 10) {
    if (REDUCED_MOTION) return;
    try { navigator.vibrate?.(ms); } catch {}
  }

  const core = createCore({
    host,
    mesh,
    audio,
    pose,
    paramsContainer: fxParamsEl,
    onFxChange: (id) => {
      fxSelect.value = id;
      // Arm/release the 21-point hand model for quales that read
      // field.pose.hands (see refreshHandsEnabled by the horns wiring).
      activeFxIdForHands = id;
      refreshHandsEnabled();
      // Re-sync the phase timer for the new quale. autoPhaseSeconds (the
      // user's intended period) is preserved across switches — if the new
      // quale lacks phase support the timer just pauses; the next quale
      // that supports phase resumes at the same period without the user
      // having to re-enable.
      syncPhaseTimer();
      refreshPhaseBtn();
      // Keep an open pool manager in sync: the phase-pool tab is scoped to
      // the active quale, and the cycle-pool tab highlights it.
      if (cycleMgr?.classList.contains('visible')) renderCycleMgrList();
      // Auto-cycle: any switch (manual or via cycleNext) restarts the
      // dwell clock so the new fx gets the full autoCycleSeconds window.
      autoCycleStartMs = performance.now();
      refreshCycleBtn();
      // The watermark bows out while the fullscreen voidstar_logo quale is
      // up (any switch path: manual, auto-cycle, qualem recall).
      syncLogoSuppression();
      // Null leaves the fx layer empty, so the full-size camera's dimmed
      // backdrop wash (opacity 0.22, meant to let an fx show over it) has
      // nothing to blend with and just reads as a dull camera. qualia.astro
      // keys off this class to show the cam at full opacity in null.
      document.body.classList.toggle('fx-null', id === 'null');
      settings.save();
    },
  });

  // Overlay (skeleton / sparks / aura / ripples / ASCII) — sits ABOVE the
  // fx canvas and runs once per frame after fx render.
  const overlay = createOverlay({
    getMainCanvas: () => core.getCanvas(),
    getStageRect:  () => getStageRect(),
  });
  core.onFrame((field) => {
    overlay.tick(field.dt, field);
    overlay.render(field);
  });
  core.onTick((field) => overlay.reactTick(field));

  // Cam walk — top-level camera drift (pan / zoom / rotate) over the whole
  // scene stack: Hydra + fx canvas + transition freeze-frame + overlay walk
  // together; the camera panel, pose pipeline, and UI above are untouched.
  // Layers are looked up fresh each tick because the fx canvas is recreated
  // on every quale switch and the Hydra / transition canvases are lazy.
  // Ticked at the reactivity cadence (never gated by the viz frame cap) so
  // beat re-aims stay sharp and the drift is smooth at any render fps.
  const camWalk = createCamWalk({
    // The fx canvas + transition freeze-frame always walk; hydra, the
    // glitch-post canvas, and the pose canvas each ride along or stay
    // pinned per the walk config's layer-scope toggles (walk card).
    getLayers: () => {
      const scope = camWalk.getConfig();
      return [
        scope.hydra ? document.getElementById('hydra-canvas') : null,
        core.getCanvas(),
        document.getElementById('qualia-transition'),
        scope.post ? overlay.postCanvas : null,
        scope.pose ? overlay.canvas : null,
        // Logo mark rides the walk only in its large centered mode (its own
        // walk toggle); corner watermarks stay pinned above the scene.
        logoMark.walksWithCam() ? logoMark.getCanvas() : null,
      ];
    },
    getStageSize: () => {
      const c = core.getCanvas();
      return c && c.width > 0 ? [c.width, c.height] : [window.innerWidth, window.innerHeight];
    },
    // Shared hard-kick detector timestamp (declared with the detector far
    // below; only read at tick time, well after init). The hardest kicks
    // re-aim all three walk axes at once; regular beats rotate through
    // them one at a time.
    getHardKickAt: () => lastHardKickAt,
  });
  core.onTick((field) => camWalk.tick(field));

  // Logo mark — the persistent void* watermark layer (logo-mark.js): a tiny
  // live rendition of the voidstar-logo quale floating above the whole scene
  // stack. Registered on onFrame AFTER the overlay listener so it paints in
  // the same gated visual cadence; it no-ops (zero cost) while disabled.
  const logoMark = createLogoMark({
    getStageRect: () => getStageRect(),
    // Detector-mode frame source: the live scene stack, bottom-up, matching
    // the DOM compositing (fx + glitch post screen-blend over Hydra) — the
    // mark scans whatever the visuals are showing, not the camera.
    getSceneLayers: () => [
      document.getElementById('hydra-canvas'),
      core.getCanvas(),
      overlay.isPostActive?.() ? overlay.postCanvas : null,
    ],
    onConfigChange: () => { settings.save(); logoCardSyncFns.forEach(fn => fn()); },
  });
  // The crawler layer climbs the logo mark (follow 'logo' / auto fallback):
  // feed it the mark's stage-relative rect, null while the mark is down.
  // …and the Strudel editor's visible words while it's open and not focused
  // (crawler-code.js; throttled DOM scan, null while typing).
  const crawlerCode = createCodeFootholds({
    getMount: () => document.getElementById('strudel-mount'),
    // strudel is declared further down this init; until then it's closed.
    isOpen: () => { try { return strudel.isOpen(); } catch { return false; } },
  });
  overlay.setCrawlerSources({
    getLogoRect: () => logoMark.getStageRelRect(),
    getCodeHolds: () => crawlerCode.scan(),
  });

  core.onFrame((field) => logoMark.frame(field));
  /** Repaint fns for the logo card rows — populated by the card wiring far
   *  below; also fired when a drag commits a custom position. */
  const logoCardSyncFns = [];
  /** Hide the watermark while the fullscreen voidstar_logo quale is active
   *  (unless the user turned that behavior off in the logo card). */
  function syncLogoSuppression() {
    logoMark.setSuppressed(
      core.activeId() === 'voidstar_logo' &&
      logoMark.getConfig().hideOnLogoQuale !== false
    );
  }

  // ── Chron — session stopwatch (τ) ─────────────────────────────────────────
  // HUD readout in the topbar (auto-hidden in zen with the rest of the bar),
  // soft minute pulses at the screen edge while in zen, warn/horizon nudges
  // in any mode. Driven from core.onFps below — that cadence (~5Hz) keeps
  // firing while paused, so the wall-clock readout never freezes mid-set.
  // QR interject — the periodic scan-to-join overlay chron can surface.
  // `entangleEngine` is wired during boot (initEntangleUI below); until then
  // the overlay resolves the printed performance code / site URL on its own.
  let entangleEngine = null;
  const qrInterject = initQRInterject({ getEntangle: () => entangleEngine });
  const chron = createChron({
    hudEl:   chronHudEl,
    pulseEl: chronPulseEl,
    isZen:   () => core.isZen(),
    // Live cps for the 'cycles' format. `strudel` is wired further down;
    // ticks only start after boot() (core.start()), long after it exists.
    getCps:  () => { try { return strudel.getStrudelCps() || 0; } catch { return 0; } },
    onQRMark: (qrCfg) => { qrInterject.show(qrCfg); },
  });
  core.onFps(() => chron.tick());

  // Rezero τ when a take starts (in-page recorder OR the OBS remote), anchored
  // to that take's start stamp, so the session clock and the "rec ● mm:ss" pill
  // are one number to read on stage instead of two unrelated clocks. Opt out on
  // the chron card ("reset on rec") when τ should measure the whole SET and a
  // take is just an event inside it — the horizon nudges re-arm on every reset.
  function chronResetForTake(startedAt) {
    if (!chron.getConfig().recReset) return;
    chron.reset(startedAt);
  }

  // ── Settings (top-level) ──────────────────────────────────────────────────
  // Whatever the page-state surface is, it gets serialized here so that a
  // page reload restores the user's exact session. Per-fx params are
  // persisted separately by core.js (per-fx localStorage keys).
  const settings = makeSettingsStore(() => ({
    fxId:           core.activeId(),
    audioTunables:  audio.getTunables(),
    audioMode,
    filePlayerLevel: filePlayer.getLevel(),
    filePlayerLoop:  filePlayer.getLoop(),
    filePlayerMuted: filePlayer.getMuted(),
    deckPitchLock:  filePlayer.getPitchLock(),
    deckTrainer:    (({ step, every, target }) => ({ step, every, target }))(filePlayer.getTrainer()),
    deckGrabSrc:    deckPanel?.querySelector('[data-qp="grab-src"]')?.value === 'mic' ? 'mic' : 'app',
    deckGrabSec:    parseFloat(deckPanel?.querySelector('[data-qp="grab-sec"]')?.value) || 10,
    deckPracticeOpen: deckPanel?.querySelector('[data-qp="practice"]')?.open !== false,
    deckOpen:       deckPanel ? deckPanel.style.display !== 'none' : false,
    recWithPlay,
    recRigStem,
    stemFormat,
    deckSyncStrudel: syncStrudelWithDeck,
    paused:         core.isPaused(),
    zen:            core.isZen(),
    poseSource:     poseSelect.value,
    camSizeIdx,
    camUnderOpacity,
    cameraRotation: getRotation(),
    mirrorMode:     getMirror(),
    showOverlay:    overlay.getOption('skeleton'),
    sparksOn:       overlay.getOption('sparks'),
    sparkStyle:     overlay.getSparkStyle(),
    auraOn:         overlay.getOption('aura'),
    handsOn:        overlay.getOption('hands'),
    nightcallOn:    nightcallUserOn(),
    ripplesOn:      overlay.getOption('ripples'),
    duoRingsOn:     overlay.getOption('duoRings'),
    duoStripsOn:    overlay.getOption('duoStrips'),
    crawlerOn:      overlay.getOption('crawler'),
    crawlerConfig:  overlay.getCrawlerConfig(),
    hornsOn,
    hornsConfig:    { ...hornsConfig },
    hat:            hatRt ? hatRt.getConfig() : (stored.hat ?? undefined),
    hardKickConfig: { ...hardKickConfig },
    glitchModes:    { ...glitchModes },
    moshConfig:     overlay.getMoshConfig(),
    edgeConfig:     overlay.getEdgeConfig(),
    asciiConfig:    overlay.getAsciiConfig(),
    stitchConfig:   overlay.getStitchConfig(),
    voxelConfig:    overlay.getVoxelConfig(),
    camWalkOn,
    camWalkConfig:  camWalk.getConfig(),
    logoOn,
    logoConfig:     logoMark.getConfig(),
    autoPhaseSeconds,
    autoPhasePeriodSec,
    autoPhaseStyle,
    autoPhaseBeatSync,
    autoCycleSeconds,
    autoCyclePeriodSec,
    autoCycleStyle,
    autoCycleSetMin,
    autoCycleBeatSync,
    transitionStyle,
    transitionMs,
    quantizeScene,
    numPoses:       pose.getNumPoses(),
    poseSmoothing:  poseSmoothingValue,
    reactSmoothing: reactSmoothingValue,
    poseThresh:     pose.getThresholds(),
    poseLingerMs:   pose.getLingerMs(),
    poseScale:      pose.getScale(),
    poseOffsetX:    pose.getOffsetX(),
    poseOffsetY:    pose.getOffsetY(),
    poseFps:        pose.getDetectFps(),
    poseModel:      pose.getModelQuality(),
    poseDetectZoom: pose.getDetectZoom(),
    lowLight:       pose.getLowLight(),
    darkStage:      darkStageOn,
    darkStagePrev,
    camAdjust:      { ...lastCamAdjust },
    vizFps:         core.getMaxFps(),
    audioCollapsed: audioCard.classList.contains('collapsed'),
    poseCollapsed:  poseCard?.classList.contains('collapsed') ?? true,
    diagCollapsed:  document.getElementById('diag-card')?.classList.contains('collapsed') ?? true,
    paramsCollapsed: document.getElementById('fx-card')?.classList.contains('collapsed') ?? false,
    moshCollapsed:  document.getElementById('mosh-card')?.classList.contains('collapsed') ?? true,
    edgeCollapsed:  document.getElementById('edge-card')?.classList.contains('collapsed') ?? true,
    asciiCollapsed: document.getElementById('ascii-card')?.classList.contains('collapsed') ?? true,
    crawlerCollapsed: document.getElementById('crawler-card')?.classList.contains('collapsed') ?? true,
    stitchCollapsed: document.getElementById('stitch-card')?.classList.contains('collapsed') ?? true,
    voxelCollapsed: document.getElementById('voxel-card')?.classList.contains('collapsed') ?? true,
    walkCollapsed:  document.getElementById('walk-card')?.classList.contains('collapsed') ?? true,
    logoCollapsed:  document.getElementById('logo-card')?.classList.contains('collapsed') ?? true,
    cameraCollapsed: cameraCard?.classList.contains('collapsed') ?? true,
    qualemCollapsed: document.getElementById('qualem-card')?.classList.contains('collapsed') ?? true,
    cameraZoom:     lastZoomValue,
    videoPos:       videoOffset,
    captureMode,
    recAutoSave:    autoSaveRec,
    recAutoFullscreen: autoFullscreenRec,
    recAutoZen:     autoZenRec,
    splitMode,
    splitRatio,
    chron:          chron.getConfig(),
    chronCollapsed: chronCard?.classList.contains('collapsed') ?? true,
  }));
  const stored = settings.load();
  camSizeIdx = stored.camSizeIdx ?? 0;
  if (typeof stored.camUnderOpacity === 'number') camUnderOpacity = stored.camUnderOpacity;
  if (SPLIT_MODES.includes(stored.splitMode)) splitMode = stored.splitMode;
  if (typeof stored.splitRatio === 'number') {
    splitRatio = Math.min(SPLIT_MAX, Math.max(SPLIT_MIN, stored.splitRatio));
  }

  // Tab capture needs getDisplayMedia, which mobile browsers don't have —
  // Chrome Android exposed it briefly (72–88) but every call failed with
  // NotAllowedError, and today it's absent there, on iOS Safari, and on
  // Samsung Internet. There's also no web API to launch the OS screen
  // recorder. So on these devices the "tab" menu item is repurposed into a
  // system-recorder helper (see the capture-menu wiring): it preps the page
  // (fullscreen, so the recording has no browser chrome) and tells the user
  // to start the OS screen recorder, which is the only thing that CAN
  // capture panels + menus + cam there.
  const tabCaptureSupported = !!navigator.mediaDevices?.getDisplayMedia;
  // Recorder capture mode — restored from settings, cycled by the
  // btn-record-mode button below. 'viewport' uses the composite canvas
  // (clean fx + overlay output, no screen-share dialog); 'tab' uses
  // getDisplayMedia({preferCurrentTab: true}) to capture the whole tab
  // including strudel REPL + sequencer panels + any open HUD cards.
  // 'obs' hands the rec button to OBS Studio over its WebSocket — the only
  // mode whose take includes the HUD, panels, strudel REPL and QR popups,
  // which for a live-coding set are the show rather than chrome around it.
  // It captures nothing itself, so it's available on every browser that has
  // WebSocket + WebCrypto (i.e. any secure context).
  // 'stream' is the same OBS remote, but the rec button drives OBS's Start /
  // Stop Streaming instead of its recording.
  let captureMode = (stored.captureMode === 'obs' || stored.captureMode === 'stream') ? stored.captureMode
                  : (stored.captureMode === 'tab' && tabCaptureSupported) ? 'tab'
                  : 'viewport';
  // Auto-save (default on): qfx recordings save with a default filename and
  // no save-dialog (which on macOS leaves fullscreen). Off = choose location.
  let autoSaveRec = stored.recAutoSave !== false;
  // Auto-fullscreen (default OFF): when on, the rec button enters fullscreen
  // first and captures qfx at full-screen resolution (one-button performance
  // capture). Off by default so a first-time rec click doesn't surprise new
  // users by jumping to fullscreen; persisted once toggled, like every other
  // setting. qfx only — tab capture can't compose with the async fullscreen
  // gesture.
  let autoFullscreenRec = stored.recAutoFullscreen === true;
  // Auto-zen (default OFF): when on, the rec button drops into zen (HUD hidden)
  // before recording — pair with auto-⛶ for a fullscreen + zen performance
  // view. Independent of auto-⛶. qfx only. Persisted like the others.
  let autoZenRec = stored.recAutoZen === true;
  // One-shot per-recording override (set by "fullscreen + rec"), read at
  // start() and cleared after — doesn't change the user's persisted mode.
  let recOverride = null;

  // ── Chron config restore ─────────────────────────────────────────────────
  // setConfig deep-merges over CHRON_DEFAULTS, so partial/legacy shapes are
  // tolerated and new keys pick up their defaults.
  if (stored.chron) chron.setConfig(stored.chron);

  // ── Restore overlay toggles from settings ────────────────────────────────
  if (typeof stored.showOverlay === 'boolean') overlay.setOption('skeleton', stored.showOverlay);
  if (typeof stored.sparksOn    === 'boolean') overlay.setOption('sparks',   stored.sparksOn);
  if (typeof stored.sparkStyle  === 'string')  overlay.setSparkStyle(stored.sparkStyle);
  if (typeof stored.auraOn      === 'boolean') overlay.setOption('aura',     stored.auraOn);
  if (typeof stored.handsOn     === 'boolean') overlay.setOption('hands',    stored.handsOn);
  if (typeof stored.nightcallOn === 'boolean') overlay.setOption('nightcall', stored.nightcallOn);
  if (typeof stored.ripplesOn   === 'boolean') overlay.setOption('ripples',  stored.ripplesOn);
  if (typeof stored.duoRingsOn  === 'boolean') overlay.setOption('duoRings',  stored.duoRingsOn);
  if (typeof stored.duoStripsOn === 'boolean') overlay.setOption('duoStrips', stored.duoStripsOn);
  if (stored.crawlerConfig && typeof stored.crawlerConfig === 'object') overlay.setCrawlerConfig(stored.crawlerConfig);
  if (typeof stored.crawlerOn   === 'boolean') overlay.setOption('crawler',  stored.crawlerOn);
  // Horns 🤘 — config first, then the toggle (wired further down with the
  // rest of the pose menu; enabling here just arms pose.setHandsEnabled).
  patchHornsConfig(stored.hornsConfig);
  patchHardKickConfig(stored.hardKickConfig);
  hornsOn = stored.hornsOn === true;
  // Glitch modes (per-button mode for ascii / mosh / edge). Migrate any
  // legacy stored.asciiMode / stored.moshOn / stored.edgeOn shape into the
  // unified glitchModes object so users coming from an earlier build keep
  // their toggles.
  const glitchModes = { ascii: 'off', mosh: 'off', edge: 'off', stitch: 'off', voxel: 'off', negative: 'off' };
  if (stored.glitchModes && typeof stored.glitchModes === 'object') {
    for (const g of GLITCH_KEYS) {
      const m = stored.glitchModes[g];
      if (typeof m === 'string' && GLITCH_MODES.includes(m)) glitchModes[g] = m;
    }
  } else {
    if (typeof stored.asciiMode === 'string' && GLITCH_MODES.includes(stored.asciiMode)) {
      glitchModes.ascii = stored.asciiMode;
    } else if (typeof stored.asciiMode === 'boolean') {
      glitchModes.ascii = stored.asciiMode ? 'on' : 'off';
    }
    if (typeof stored.moshOn === 'boolean') glitchModes.mosh = stored.moshOn ? 'on' : 'off';
    if (typeof stored.edgeOn === 'boolean') glitchModes.edge = stored.edgeOn ? 'on' : 'off';
  }
  // Match overlay options to modes at boot time. Reactive modes (blip /
  // flip) start with the glitch off and let the kick trigger flip it on.
  // The mutex inside overlay.setOption means only the last 'on' glitch in
  // iteration order ends up rendering — fine, since only one renders anyway.
  for (const g of GLITCH_KEYS) overlay.setOption(g, glitchModes[g] === 'on');
  // Per-glitch blip auto-clear timestamps (epoch ms; 0 = inactive).
  const blipExpiresAt = { ascii: 0, mosh: 0, edge: 0, stitch: 0, voxel: 0, negative: 0 };

  // Cam walk — restore tunables + on/off from settings. setEnabled(true)
  // starts the drift immediately; the walk itself only advances once
  // core.start() begins ticking.
  let camWalkOn = stored.camWalkOn === true;
  if (stored.camWalkConfig) camWalk.setConfig(stored.camWalkConfig);
  camWalk.setEnabled(camWalkOn);

  // Logo mark — restore tunables + on/off (default OFF; the GL layer is only
  // built on first enable).
  let logoOn = stored.logoOn === true;
  if (stored.logoConfig) logoMark.setConfig(stored.logoConfig);
  logoMark.setEnabled(logoOn);

  // Audio mode. The button cycles through four real-world states:
  //   off → mic (mic only) → mix (strudel + seq, no mic) → all (everything)
  // The 'mic' mode is useful at venues — feed reactivity from a shared
  // PA / room mic without adding the direct engine streams.
  //
  // Migrations across earlier shapes:
  //   - `audioOn` boolean: true → 'all' (legacy mic mode also wanted reactivity), false → 'off'.
  //   - older `audioMode` ∈ {off, mic, strudel, sequencer, mix, all}:
  //       'mic' → 'mic'  (mic-only intent preserved)
  //       'all' → 'all'
  //       'strudel'/'sequencer'/'mix' → 'mix'  (preserve "engines, no mic" intent)
  //       'off' → 'off'
  let audioMode;
  if (typeof stored.audioMode === 'string') {
    if (stored.audioMode === 'all') audioMode = 'all';
    else if (stored.audioMode === 'mic') audioMode = 'mic';
    else if (stored.audioMode === 'off') audioMode = 'off';
    else audioMode = 'mix';
  } else if (typeof stored.audioOn === 'boolean') {
    audioMode = stored.audioOn ? 'all' : 'off';
  } else {
    audioMode = 'off';
  }
  // Mosh / edge / stitch / voxel config restore (overlay options themselves are
  // derived from glitchModes above).
  if (stored.moshConfig) overlay.setMoshConfig(stored.moshConfig);
  if (stored.edgeConfig) overlay.setEdgeConfig(stored.edgeConfig);
  if (stored.asciiConfig) overlay.setAsciiConfig(stored.asciiConfig);
  if (stored.stitchConfig) overlay.setStitchConfig(stored.stitchConfig);
  if (stored.voxelConfig) overlay.setVoxelConfig(stored.voxelConfig);

  // ── Pose smoothing + thresholds restore ──────────────────────────────────
  let poseSmoothingValue = SMOOTH_DEFAULT;
  if (typeof stored.poseSmoothing === 'number') {
    poseSmoothingValue = clampSmoothing(stored.poseSmoothing);
    pose.setSmoothing(poseSmoothingValue);
  }
  if (stored.poseThresh) pose.setThresholds(stored.poseThresh);
  // Model quality — restored before the camera starts, so the first
  // buildLandmarker already loads the chosen model (no rebuild needed).
  if (typeof stored.poseModel === 'string') pose.setModelQuality(stored.poseModel);
  if (stored.lowLight && typeof stored.lowLight === 'object') pose.setLowLight(stored.lowLight);
  if (typeof stored.poseDetectZoom === 'number') pose.setDetectZoom(stored.poseDetectZoom);
  darkStageOn = stored.darkStage === true;
  if (stored.darkStagePrev && typeof stored.darkStagePrev === 'object') {
    darkStagePrev = stored.darkStagePrev;
  }
  if (stored.camAdjust && typeof stored.camAdjust === 'object') {
    Object.assign(lastCamAdjust, stored.camAdjust);
  }

  // Global reactive de-jitter (audio + pose modulation low-pass; see core.js).
  let reactSmoothingValue = (typeof stored.reactSmoothing === 'number') ? stored.reactSmoothing : 0.3;
  core.setReactSmoothing(reactSmoothingValue);

  if (typeof stored.numPoses === 'number') pose.setNumPoses(stored.numPoses);

  // ── Populate fx selector ──────────────────────────────────────────────────
  for (const mod of mesh.list()) {
    const opt = document.createElement('option');
    opt.value = mod.id;
    opt.textContent = mod.name;
    fxSelect.appendChild(opt);
  }
  fxSelect.addEventListener('change', () => {
    const nextId = fxSelect.value;
    echo.log(`qualia.quale('${nextId}')`);
    quantizedSceneChange(() => {
      runSceneTransition();
      core.setActive(nextId).catch(err => console.error('[qualia] setActive failed:', err));
    });
  });

  // ── Per-quale fps memory + picker badge ───────────────────────────────────
  // Remember how each quale actually performed on THIS device+display and show
  // it in the picker, so "which quale is safe on this venue's laptop+projector"
  // is UI, not memory. A rolling median-ish EMA per quale id, sampled only
  // after a short warmup (shader compile / first-frame allocation is not
  // representative). Options gain a dim "· <fps>" suffix, and a "⚠" when a
  // quale has historically dropped below 30 fps here.
  const FXFPS_KEY = 'voidstar.qualia.fxfps';
  let _fxFps = {};
  try { _fxFps = JSON.parse(localStorage.getItem(FXFPS_KEY)) || {}; } catch {}
  let _fxFpsSaveT = 0;
  function annotateFxOptions() {
    for (const opt of fxSelect.options) {
      const mod = mesh.get(opt.value);
      const base = mod?.name || opt.value;
      const fps = _fxFps[opt.value];
      opt.textContent = fps ? `${fps < 30 ? '⚠ ' : ''}${base} · ${Math.round(fps)}` : base;
      // Programmatic-name discoverability: hover shows the id + the call.
      opt.title = `id: ${opt.value} — qualia.quale('${opt.value}') / quale("${opt.value}")`;
    }
  }
  // Re-label right before the dropdown opens so the numbers are current.
  fxSelect.addEventListener('mousedown', annotateFxOptions);
  fxSelect.addEventListener('focus', annotateFxOptions);
  annotateFxOptions();
  let _fxActiveId = null, _fxActiveSince = 0;
  core.onFps((fps) => {
    const id = core.activeId?.();
    if (!id || !fps) return;
    const t = performance.now();
    // Skip the first ~2.5 s after a swap — warmup fps (shader compile /
    // first-frame allocation) isn't representative of steady state.
    if (id !== _fxActiveId) { _fxActiveId = id; _fxActiveSince = t; return; }
    if (t - _fxActiveSince < 2500) return;
    const prev = _fxFps[id] || fps;
    _fxFps[id] = prev + (fps - prev) * 0.05;   // slow EMA → a stable median-ish
    if (t - _fxFpsSaveT > 4000) {
      _fxFpsSaveT = t;
      try { localStorage.setItem(FXFPS_KEY, JSON.stringify(_fxFps)); } catch {}
    }
  });

  // ── Audio panel ───────────────────────────────────────────────────────────
  const audioPanel = buildAudioPanel({
    root: audioCard,
    presets: AUDIO_PRESETS,
    onTunablesChange: (delta) => {
      audio.setTunables(delta);
      audioPanel.setActivePreset(null);
      settings.save();
    },
    onPreset: (name) => {
      const p = AUDIO_PRESETS[name];
      if (!p) return;
      audio.setTunables(p);
      audioPanel.setTunables(p);
      audioPanel.setActivePreset(name);
      settings.save();
    },
    // Live input channel — pre gain feeds reactivity + monitor + recording;
    // the output fader/mute gate only what's heard/recorded.
    onMonitor: (level) => audio.setInputLevel(level),
    onInputMute: (muted) => audio.setInputMuted(muted),
    onMicGain: (v) => audio.setInputGain(v),
  });
  // Keep the audio-panel input controls in sync when the channel is changed
  // elsewhere (the mixer's mic strip writes the same shared channel), and
  // paint the persisted values on load.
  audio.onInputChange?.((m) => audioPanel.setInput(m));
  audioPanel.setInput(audio.getInput());
  // (Double-click-to-reset for every range slider is already handled by the
  // delegated handler below; the looper's dynamic sliders now carry a default
  // value attribute so they participate too.)
  if (stored.audioTunables) {
    audio.setTunables(stored.audioTunables);
    audioPanel.setTunables(stored.audioTunables);
  } else {
    audio.setTunables(AUDIO_PRESETS.default);
    audioPanel.setTunables(AUDIO_PRESETS.default);
    audioPanel.setActivePreset('default');
  }

  // ── Audio-file player ──────────────────────────────────────────────────────
  // Play an existing track (mp3/wav/…) through the qualia signal: it drives the
  // visual reactivity, monitors out to the speakers/PA, and lands in the
  // recordable mix — gated (like every source) by the audio mode's filter, so
  // it's present in 'mix'/'all'. Adopted as the 'file' source only while it's
  // actually sounding. Play the rig over the top in 'all' mode.
  const fpRoot     = deckPanel?.querySelector('[data-qp="audio-file"]');
  const fpInput    = fpRoot?.querySelector('[data-qp="file-input"]');
  const fpOpen     = fpRoot?.querySelector('[data-qp="file-open"]');
  const fpName     = fpRoot?.querySelector('[data-qp="file-name"]');
  // Transport + mute live in the deck HEADER now (parity with rig/strudel/vox),
  // so they're addressed by id rather than scoped to the file-player body.
  const fpPlay     = document.getElementById('btn-deck-play');
  const fpStop     = document.getElementById('btn-deck-stop');
  const fpMute     = document.getElementById('btn-deck-mute');
  const fpLoop     = fpRoot?.querySelector('[data-qp="file-loop"]');
  const fpWaveWrap = fpRoot?.querySelector('[data-qp="file-wave-wrap"]');
  const fpWave     = fpRoot?.querySelector('canvas[data-qp="file-wave"]');
  const fpScope    = fpRoot?.querySelector('canvas[data-qp="file-scope"]');
  const fpTime     = fpRoot?.querySelector('[data-qp="file-time"]');
  const fpLevelRow = fpRoot?.querySelector('[data-qp="file-level"]');
  const fpLevel    = fpLevelRow?.querySelector('input[type=range]');
  const fpLevelVal = fpLevelRow?.querySelector('.qp-val');
  let _fpScrubbing = false;
  const fmtClock = (s) => {
    s = Math.max(0, Math.floor(s || 0));
    return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
  };

  // Adopt/release the player's output analyser as the 'file' audio source —
  // present only while the track is actually playing (audio-file.js calls this
  // on every play / pause / stop / natural end).
  function syncFilePlayerFeed() {
    try {
      const an   = filePlayer.getFeedAnalyser?.();
      const fctx = filePlayer.getContext?.();
      if (filePlayer.isActive?.() && an && fctx) audio.adoptAnalyser(fctx, an, 'file');
      else audio.releaseAdopted('file');
    } catch (e) {
      console.warn('[qualia] file player feed sync failed:', e);
    }
  }

  function paintFilePlayer(st) {
    const s = st || filePlayer.getState();
    if (fpName) {
      fpName.textContent = s.name || 'no file';
      fpName.classList.toggle('loaded', !!s.ready);
      fpName.title = s.name || 'No file loaded';
    }
    if (fpPlay) {
      fpPlay.disabled = !s.ready;
      fpPlay.textContent = s.playing ? '⏸' : '▶';
      fpPlay.classList.toggle('active', s.playing);
    }
    if (fpStop) fpStop.disabled = !s.ready;
    if (fpMute) {
      fpMute.textContent = s.muted ? 'mute' : 'live';
      fpMute.classList.toggle('muted', s.muted);
    }
    if (fpLoop) fpLoop.classList.toggle('active', s.loop);
    // Mirror the level here too, so a move from the mixer's deck channel shows
    // on the panel's own slider (setting .value to the same string is a no-op
    // for the 'input' event, so this never feeds back on the user's own drag).
    if (fpLevel && fpLevelVal && typeof s.level === 'number') {
      const lv = String(s.level);
      if (fpLevel.value !== lv) fpLevel.value = lv;
      fpLevelVal.textContent = `${Math.round(s.level * 100)}%`;
    }
    if (fpWaveWrap) fpWaveWrap.classList.toggle('loaded', !!s.ready);
    // The playhead + waveform are drawn by the deck rAF loop (drawDeckWave);
    // here we only keep the clock in sync (leave it alone mid-scrub).
    if (fpTime && !_fpScrubbing) fpTime.textContent = `${fmtClock(s.position)} / ${fmtClock(s.duration)}`;
    paintPractice(s);
  }

  const filePlayer = createAudioFilePlayer({
    onFeedChange: () => syncFilePlayerFeed(),
    onState:      (s) => paintFilePlayer(s),
  });

  async function loadPlayerFile(file) {
    if (!file) return;
    if (fpName) { fpName.textContent = 'loading…'; fpName.classList.remove('loaded'); }
    const ok = await filePlayer.load(file);
    if (!ok && fpName) { fpName.textContent = 'load failed'; fpName.title = 'Could not decode that file'; }
    paintFilePlayer();
  }

  fpOpen?.addEventListener('click', () => fpInput?.click());
  fpInput?.addEventListener('change', () => {
    const f = fpInput.files && fpInput.files[0];
    if (f) loadPlayerFile(f);
    fpInput.value = '';   // let the same file be re-picked later
  });
  // Drag-and-drop an audio file onto the player box.
  if (fpRoot) {
    fpRoot.addEventListener('dragover', (e) => { e.preventDefault(); fpRoot.classList.add('drag'); });
    fpRoot.addEventListener('dragleave', () => fpRoot.classList.remove('drag'));
    fpRoot.addEventListener('drop', (e) => {
      e.preventDefault();
      fpRoot.classList.remove('drag');
      const f = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
      if (f && /^audio\//.test(f.type || '')) loadPlayerFile(f);
    });
  }

  // Play/pause is orchestrated by onFilePlayClicked (defined with the
  // session-recording block below) so a "rec with play" take can start the
  // recorder BEFORE playback — capturing the track from its very first sample.
  fpPlay?.addEventListener('click', () => { void onFilePlayClicked(); });
  fpStop?.addEventListener('click', () => filePlayer.stop());
  fpLoop?.addEventListener('click', () => {
    filePlayer.setLoop(!filePlayer.getLoop());
    settings.save();
    echo.log(`qualia.player.loop(${filePlayer.getLoop()})`);
  });
  fpMute?.addEventListener('click', () => { filePlayer.setMuted(!filePlayer.getMuted()); settings.save(); });

  // ── Video quale clip audio ─────────────────────────────────────────────────
  // The video fx taps its own <video> element (video-audio-tap.js) once a clip
  // is audible; this is the bridge that registers it as the 'video' source —
  // reactivity + recording, gated like 'file' by the audio mode's filter.
  globalThis.__qualiaVideoAudio = {
    adopt:   (ctx, an) => audio.adoptAnalyser(ctx, an, 'video'),
    release: () => audio.releaseAdopted('video'),
  };

  // ── App audio capture ──────────────────────────────────────────────────────
  // Another app's audio (Spotify, a YouTube tab, …) as the 'app' source, via the
  // browser's share picker — see app-capture.js for what each browser/OS allows.
  // Reactivity + recording only (the app is already audible), gated like 'file'.
  const acBtn   = fpRoot?.querySelector('[data-qp="app-capture"]');
  const acLabel = fpRoot?.querySelector('[data-qp="app-capture-label"]');
  const appCapture = createAppCapture({ onChange: () => { syncAppCapture(); syncGrabBtn(); } });
  function syncAppCapture() {
    const an = appCapture.getFeedAnalyser(), actx = appCapture.getContext();
    if (appCapture.isActive() && an && actx) audio.adoptAnalyser(actx, an, 'app');
    else audio.releaseAdopted('app');
    const on = appCapture.isActive();
    if (acBtn) {
      acBtn.textContent = on ? 'stop app audio' : 'capture app audio…';
      acBtn.classList.toggle('active', on);
      acBtn.setAttribute('aria-pressed', String(on));
    }
    if (acLabel && appCapture.isSupported()) {
      acLabel.textContent = on ? appCapture.getLabel() : 'off';
      acLabel.classList.toggle('loaded', on);
    }  }
  if (acBtn && !appCapture.isSupported()) {
    acBtn.disabled = true;
    acBtn.title = 'App audio capture needs desktop Chrome / Edge.';
    // Tooltips don't show on touch, so say it in the label too.
    if (acLabel) acLabel.textContent = 'desktop chrome / edge only';
  }
  acBtn?.addEventListener('click', async () => {
    if (appCapture.isActive()) { await appCapture.stop(); return; }
    try {
      await appCapture.start();
      // Same bump as deck play: 'off' → 'mix', 'mic' → 'all', so it's heard by the visuals.
      if (audioMode === 'off') await setAudioMode('mix');
      else if (audioMode === 'mic') await setAudioMode('all');
    } catch (err) {
      // Dismissing the picker is a NotAllowedError — not worth an alert.
      if (err?.name !== 'NotAllowedError' && err?.name !== 'AbortError') alert(err?.message || String(err));
    }
  });
  syncAppCapture();

  // ── Lick practice (deck) ───────────────────────────────────────────────────
  // Loop a region, slow it down with the pitch held, transpose, ramp the speed
  // back up — and grab the last few seconds of captured app audio into the deck
  // so a lick from Spotify can be looped without owning the file. The engine is
  // audio-file.js (+ deck-practice.js); this is just the controls. Speed and
  // transpose deliberately DON'T persist (a deck left at 65 % must never
  // surprise a gig); pitch lock, the trainer setup and the grab length do.
  const prRoot    = deckPanel?.querySelector('[data-qp="practice"]');
  const prQ       = (k) => prRoot?.querySelector(`[data-qp="${k}"]`);
  const prSum     = prQ('practice-sum');
  const prGrabSrc = prQ('grab-src');
  const prGrabSec = prQ('grab-sec');
  const prGrab    = prQ('grab');
  const prMarkA   = prQ('mark-a');
  const prMarkB   = prQ('mark-b');
  const prClear   = prQ('mark-clear');
  const prRegion  = prQ('region-label');
  const prSpeed   = prQ('speed');
  const prSpeedV  = prQ('speed-val');
  const prChips   = prRoot ? [...prRoot.querySelectorAll('[data-qp="speed-chip"]')] : [];
  const prLock    = prQ('pitch-lock');
  const prTrDown  = prQ('transpose-down');
  const prTrUp    = prQ('transpose-up');
  const prTrZero  = prQ('transpose-reset');
  const prTrVal   = prQ('transpose-val');
  const prTrainer = prQ('trainer');
  const prTStep   = prQ('trainer-step');
  const prTEvery  = prQ('trainer-every');
  const prTTarget = prQ('trainer-target');
  const fmtClockMs = (t) => {
    const m = Math.floor(t / 60), sec = t - m * 60;
    return `${m}:${sec < 10 ? '0' : ''}${sec.toFixed(1)}`;
  };
  const pct = (r) => `${Math.round(r * 100)}%`;

  function paintPractice(st) {
    if (!prRoot) return;
    const s = st || filePlayer.getState();
    const rate = s.rate ?? 1, tr = s.transpose ?? 0;
    if (prSpeed && document.activeElement !== prSpeed) prSpeed.value = String(rate);
    if (prSpeedV) { prSpeedV.textContent = pct(rate); prSpeedV.classList.toggle('hot', rate !== 1); }
    for (const b of prChips) b.classList.toggle('active', Math.abs(parseFloat(b.dataset.rate) - rate) < 0.001);
    if (prLock) { prLock.classList.toggle('active', !!s.pitchLock); prLock.setAttribute('aria-pressed', String(!!s.pitchLock)); }
    if (prTrVal) { prTrVal.textContent = `${tr > 0 ? '+' : ''}${tr} st`; prTrVal.classList.toggle('hot', tr !== 0); }
    const reg = s.region;
    if (prRegion) {
      prRegion.textContent = reg ? `${fmtClockMs(reg.start)} – ${fmtClockMs(reg.end)}${s.loop ? '' : ' (loop off)'}` : 'whole track';
      prRegion.classList.toggle('hot', !!reg && s.loop);
    }
    for (const b of [prMarkA, prMarkB]) if (b) b.disabled = !s.ready;
    if (prClear) prClear.disabled = !reg;
    if (prMarkA) prMarkA.classList.toggle('active', (s.marks?.a ?? -1) >= 0);
    if (prMarkB) prMarkB.classList.toggle('active', (s.marks?.b ?? -1) >= 0);
    const t = s.trainer || {};
    if (prTrainer) {
      prTrainer.classList.toggle('active', !!t.on);
      prTrainer.setAttribute('aria-pressed', String(!!t.on));
      prTrainer.textContent = t.on ? 'training' : 'trainer';
    }
    if (prTStep && t.step != null && document.activeElement !== prTStep) prTStep.value = String(t.step);
    if (prTEvery && t.every != null && document.activeElement !== prTEvery) prTEvery.value = String(t.every);
    if (prTTarget && t.target != null && document.activeElement !== prTTarget) prTTarget.value = String(t.target);
    if (prSum) {
      const bits = [];
      if (rate !== 1) bits.push(pct(rate));
      if (tr) bits.push(`${tr > 0 ? '+' : ''}${tr} st`);
      if (reg && s.loop) bits.push('A/B');
      if (t.on) bits.push('training');
      prSum.textContent = bits.length ? `· ${bits.join(' · ')}` : '';
    }
  }

  // Grab sources: 'app' = the share-picker capture's ring (app-capture.js);
  // 'mic' = a ring on qualia's own mic input — pick a loopback device
  // (BlackHole, VB-Cable, a PipeWire monitor) as the mic to grab from the
  // Spotify desktop app. The mic ring only exists while 'mic' is selected and
  // the mic is open; a light 1 s check re-attaches it when the mic device
  // changes (audio.js reopens the stream).
  let micRing = null, micRingBusy = false, micRingTimer = 0;
  const grabSrc = () => (prGrabSrc?.value === 'mic' ? 'mic' : 'app');
  async function syncMicRing() {
    const stream = grabSrc() === 'mic' ? audio.getMicStream?.() : null;
    const live = stream && stream.active ? stream : null;
    if (micRing && micRing.stream !== live) { micRing.dispose(); micRing = null; }
    if (live && !micRing && !micRingBusy) {
      micRingBusy = true;
      try { micRing = await createStreamRing(live); }
      catch (err) { console.warn('[qualia] mic lookback ring failed:', err); }
      finally { micRingBusy = false; }
      // Lost the race with a source switch / device change — drop it.
      if (micRing && (grabSrc() !== 'mic' || audio.getMicStream?.() !== micRing.stream)) { micRing.dispose(); micRing = null; }
    }
    syncGrabBtn();
  }
  function applyGrabSrc() {
    if (grabSrc() === 'mic') {
      if (!micRingTimer) micRingTimer = setInterval(() => { void syncMicRing(); }, 1000);
      void syncMicRing();
    } else {
      if (micRingTimer) { clearInterval(micRingTimer); micRingTimer = 0; }
      if (micRing) { micRing.dispose(); micRing = null; }
      syncGrabBtn();
    }
  }

  function syncGrabBtn() {
    if (!prGrab) return;
    const mic = grabSrc() === 'mic';
    const ok = mic ? !!micRing : (appCapture.isActive() && appCapture.canGrab());
    prGrab.disabled = !ok;
    prGrab.textContent = `grab last ${prGrabSec?.value || 10}s`;
    prGrab.title = ok
      ? `Grab the last few seconds of the ${mic ? 'mic input' : 'captured app audio'} into the deck (⇧O) — then set A/B on the lick and slow it down.`
      : mic
        ? 'Open the mic first: pick your loopback device (e.g. BlackHole 2ch) as the mic and set audio to mic or all. The grab pulls from its last 40 s.'
        : 'Turn on "capture app audio…" first — the grab pulls from its lookback (last 40 s).';
  }

  async function grabIntoDeck() {
    const mic = grabSrc() === 'mic';
    if (mic ? !micRing : (!appCapture.isActive() || !appCapture.canGrab())) { syncGrabBtn(); return false; }
    const sec = parseFloat(prGrabSec?.value) || 10;
    if (prGrab) { prGrab.disabled = true; prGrab.textContent = 'grabbing…'; }
    const got = await (mic ? micRing.grab(sec) : appCapture.grab(sec));
    syncGrabBtn();
    if (!got) return false;
    const now = new Date();
    const label = `grab${mic ? ' · mic' : ''} · ${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}:${String(now.getSeconds()).padStart(2, '0')}`;
    const ok = await filePlayer.loadBuffer(got.chans, got.sampleRate, label);
    if (ok) filePlayer.setLoop(true);   // a grab is for looping
    paintFilePlayer();
    settings.save();
    return ok;
  }

  prGrab?.addEventListener('click', () => { void grabIntoDeck(); });
  prGrabSec?.addEventListener('change', () => { syncGrabBtn(); settings.save(); });
  prGrabSrc?.addEventListener('change', () => { applyGrabSrc(); settings.save(); });
  prMarkA?.addEventListener('click', () => {
    const p = filePlayer.getPosition(), m = filePlayer.getMarks();
    // A past an existing B drops B, so A always starts a fresh region.
    filePlayer.setRegion(p, m.b >= 0 && m.b > p + 0.05 ? m.b : null);
  });
  prMarkB?.addEventListener('click', () => {
    const p = filePlayer.getPosition(), m = filePlayer.getMarks();
    if (!filePlayer.setRegion(m.a >= 0 && m.a < p ? m.a : null, p)) return;
    filePlayer.setLoop(true);
    settings.save();
  });
  prClear?.addEventListener('click', () => filePlayer.clearRegion());
  if (prSpeed) {
    prSpeed.addEventListener('input', () => {
      filePlayer.setRate(parseFloat(prSpeed.value));
      echo.log(`qualia.player.speed(${fmtVal(filePlayer.getRate())})`, 'player.speed');
    });
    prSpeed.addEventListener('dblclick', () => filePlayer.setRate(1));
  }
  for (const b of prChips) b.addEventListener('click', () => {
    filePlayer.setRate(parseFloat(b.dataset.rate));
    echo.log(`qualia.player.speed(${fmtVal(filePlayer.getRate())})`, 'player.speed');
  });
  prLock?.addEventListener('click', () => {
    filePlayer.setPitchLock(!filePlayer.getPitchLock());
    settings.save();
    echo.log(`qualia.player.pitchLock(${filePlayer.getPitchLock()})`);
  });
  const echoTranspose = () => echo.log(`qualia.player.transpose(${filePlayer.getTranspose()})`, 'player.transpose');
  prTrDown?.addEventListener('click', () => { filePlayer.setTranspose(filePlayer.getTranspose() - 1); echoTranspose(); });
  prTrUp?.addEventListener('click', () => { filePlayer.setTranspose(filePlayer.getTranspose() + 1); echoTranspose(); });
  prTrZero?.addEventListener('click', () => { filePlayer.setTranspose(0); echoTranspose(); });
  prTrainer?.addEventListener('click', () => {
    const on = !filePlayer.getTrainer().on;
    // Turning it on also turns loop on — the trainer counts loop passes.
    if (on && !filePlayer.getLoop()) filePlayer.setLoop(true);
    filePlayer.setTrainer({ on });
  });
  const trainerCfgChanged = () => {
    filePlayer.setTrainer({
      step: parseFloat(prTStep?.value) || 0.05,
      every: parseInt(prTEvery?.value, 10) || 2,
      target: parseFloat(prTTarget?.value) || 1,
    });
    settings.save();
  };
  for (const el of [prTStep, prTEvery, prTTarget]) el?.addEventListener('change', trainerCfgChanged);
  prRoot?.addEventListener('toggle', () => settings.save());

  // Restore the persisted practice setup (not speed / transpose — see above).
  if (typeof stored.deckPitchLock === 'boolean') filePlayer.setPitchLock(stored.deckPitchLock);
  if (stored.deckTrainer && typeof stored.deckTrainer === 'object') {
    const { step, every, target } = stored.deckTrainer;
    filePlayer.setTrainer({ step, every, target });
  }
  if (prGrabSec && stored.deckGrabSec && [...prGrabSec.options].some(o => o.value === String(stored.deckGrabSec))) {
    prGrabSec.value = String(stored.deckGrabSec);
  }
  if (prRoot && stored.deckPracticeOpen === false) prRoot.open = false;
  if (prGrabSrc && stored.deckGrabSrc === 'mic') prGrabSrc.value = 'mic';
  applyGrabSrc();

  // ── Deck waveform (scrubber) + realtime scope ──────────────────────────────
  // The overall waveform doubles as the scrubber — click/drag maps x → time and
  // seeks on release (a single seek, so dragging never restarts the source
  // repeatedly). A live playhead + a small output scope draw from ONE rAF loop
  // gated on the deck panel being open (idle-cheap when paused, fully stopped
  // when the panel is closed). Peaks are computed once per track and cached.
  let _scrubTime = -1;                    // target time while dragging (−1 = not dragging)
  let wavePeaks = null, waveBuf = null;   // cached min/max peaks + the buffer they're for
  let waveOff = null, waveOffKey = '';    // offscreen static-waveform bitmap + its (size,buffer) key
  let scopeBuf = null;                    // reused byte buffer for the scope trace
  let deckRAF = 0, deckSkip = false;
  let _regionDrag = null;                 // A/B handle drag / shift-draw in progress

  // Deck waveform/scope colours follow the active theme's accents (cyan for the
  // wave + playhead, pink while scrubbing / near clip) instead of hardcoded
  // hues — the deck now recolors with the theme like the pose/spectrum canvases.
  // Cached; re-read on theme change, and the static-waveform bitmap is dropped
  // so it repaints in-family. On voidstar these resolve to the original values.
  let DECK_K = readKnobs();
  onThemeChange(() => { DECK_K = readKnobs(); waveOff = null; waveOffKey = ''; });

  const deckDpr = () => Math.min(2, window.devicePixelRatio || 1);
  // Size a canvas's backing store to its layout box (DPR-aware); true if changed.
  function fitDeckCanvas(cv) {
    if (!cv) return false;
    const r = cv.getBoundingClientRect();
    const w = Math.max(1, Math.round(r.width * deckDpr()));
    const h = Math.max(1, Math.round(r.height * deckDpr()));
    if (cv.width === w && cv.height === h) return false;
    cv.width = w; cv.height = h;
    return true;
  }

  // Render the static waveform to an offscreen bitmap, rebuilt only when the
  // track or the canvas size changes (peaks are re-walked only on a new track).
  function ensureWaveOffscreen() {
    const buf = filePlayer.getBuffer?.();
    if (!buf) { wavePeaks = waveBuf = waveOff = null; waveOffKey = ''; return null; }
    if (buf !== waveBuf) { wavePeaks = computePeaks(buf, 2048); waveBuf = buf; }
    const W = fpWave.width, H = fpWave.height;
    const key = `${W}x${H}:${wavePeaks ? wavePeaks.min.length : 0}:${buf.length}`;
    if (waveOff && waveOffKey === key) return waveOff;
    if (!waveOff) waveOff = document.createElement('canvas');
    waveOff.width = W; waveOff.height = H;
    const g = waveOff.getContext('2d');
    const mid = H / 2;
    g.clearRect(0, 0, W, H);
    g.strokeStyle = 'rgba(255,255,255,0.06)'; g.lineWidth = 1;
    g.beginPath(); g.moveTo(0, mid + 0.5); g.lineTo(W, mid + 0.5); g.stroke();
    if (wavePeaks) {
      const bins = wavePeaks.min.length, amp = mid * 0.94;
      g.strokeStyle = DECK_K.ac.cyan.rgba(0.5); g.lineWidth = 1; g.beginPath();
      for (let x = 0; x < W; x++) {
        const b0 = Math.floor(x / W * bins);
        const b1 = Math.max(b0 + 1, Math.floor((x + 1) / W * bins));
        let lo = 1, hi = -1;
        for (let b = b0; b < b1 && b < bins; b++) {
          if (wavePeaks.min[b] < lo) lo = wavePeaks.min[b];
          if (wavePeaks.max[b] > hi) hi = wavePeaks.max[b];
        }
        if (hi < lo) { lo = 0; hi = 0; }
        g.moveTo(x + 0.5, mid - hi * amp);
        g.lineTo(x + 0.5, mid - lo * amp);
      }
      g.stroke();
    }
    waveOffKey = key;
    return waveOff;
  }

  function drawDeckWave() {
    if (!fpWave) return;
    fitDeckCanvas(fpWave);
    const g = fpWave.getContext('2d');
    const W = fpWave.width, H = fpWave.height;
    g.clearRect(0, 0, W, H);
    const off = ensureWaveOffscreen();
    if (!off) return;                       // no track loaded — empty label shows through
    g.drawImage(off, 0, 0);
    const dur = filePlayer.getDuration?.() || 0;
    if (dur > 0) drawDeckRegion(g, W, H, dur);
    if (dur > 0) {
      const t = _scrubTime >= 0 ? _scrubTime : (filePlayer.getPosition?.() || 0);
      const x = Math.max(0, Math.min(1, t / dur)) * W;
      g.fillStyle = DECK_K.ac.cyan.rgba(0.10);        // played-region tint
      g.fillRect(0, 0, x, H);
      g.strokeStyle = _scrubTime >= 0 ? DECK_K.ac.pink.rgba(0.95) : DECK_K.ac.cyan.rgba(0.95);
      g.lineWidth = Math.max(1, Math.round(deckDpr()));
      g.beginPath(); g.moveTo(x + 0.5, 0); g.lineTo(x + 0.5, H); g.stroke();
    }
  }

  // A/B loop region over the waveform: a tint between the markers (stronger
  // while loop is on), the outside dimmed, and a handle line at each set mark.
  function drawDeckRegion(g, W, H, dur) {
    const m = _regionDrag ? _regionDrag.preview : filePlayer.getMarks?.();
    if (!m || (m.a < 0 && m.b < 0)) return;
    const looping = !!filePlayer.getLoop?.();
    const xa = (m.a >= 0 ? m.a : 0) / dur * W;
    const xb = (m.b >= 0 ? m.b : dur) / dur * W;
    g.fillStyle = 'rgba(0,0,0,0.35)';
    g.fillRect(0, 0, Math.max(0, xa), H);
    g.fillRect(xb, 0, Math.max(0, W - xb), H);
    g.fillStyle = DECK_K.ac.pink.rgba(looping ? 0.12 : 0.05);
    g.fillRect(xa, 0, Math.max(0, xb - xa), H);
    g.strokeStyle = DECK_K.ac.pink.rgba(looping ? 0.95 : 0.5);
    g.lineWidth = Math.max(1, Math.round(deckDpr()));
    g.fillStyle = DECK_K.ac.pink.rgba(looping ? 0.95 : 0.5);
    const tab = Math.round(5 * deckDpr());
    for (const [x, set, dir] of [[xa, m.a >= 0, 1], [xb, m.b >= 0, -1]]) {
      if (!set) continue;
      g.beginPath(); g.moveTo(x + 0.5, 0); g.lineTo(x + 0.5, H); g.stroke();
      // Small flag at the top so the handle reads as grabbable.
      g.beginPath(); g.moveTo(x, 0); g.lineTo(x + dir * tab, 0); g.lineTo(x, tab * 1.6); g.closePath(); g.fill();
    }
  }

  function drawDeckScope() {
    if (!fpScope) return;
    fitDeckCanvas(fpScope);
    const g = fpScope.getContext('2d');
    const W = fpScope.width, H = fpScope.height, mid = H / 2;
    g.clearRect(0, 0, W, H);
    g.lineWidth = 1; g.strokeStyle = 'rgba(255,255,255,0.06)';
    g.beginPath(); g.moveTo(0, mid); g.lineTo(W, mid); g.stroke();
    const an = filePlayer.isActive?.() ? filePlayer.getFeedAnalyser?.() : null;
    if (an) {
      const n = an.fftSize;
      if (!scopeBuf || scopeBuf.length !== n) scopeBuf = new Uint8Array(n);
      an.getByteTimeDomainData(scopeBuf);
      const peak = traceWave(g, scopeBuf, n, W, mid, 1);   // true-scale (file plays near full-scale)
      g.lineWidth = Math.max(1, Math.round(deckDpr()));
      g.strokeStyle = peak > 0.985 ? DECK_K.ac.pink.rgba(0.95) : DECK_K.ac.cyan.rgba(0.9);
      g.stroke();
    } else {
      idleTrace(g, W, mid);                  // faint sine when the track is silent
    }
  }

  function deckDrawLoop() {
    // Self-stop when the panel is closed; setDeckOpen restarts it on open.
    if (!deckPanel || deckPanel.style.display === 'none') { deckRAF = 0; return; }
    deckRAF = requestAnimationFrame(deckDrawLoop);
    deckSkip = !deckSkip;
    if (deckSkip) return;                    // halve frames → ~30 fps on a 60 Hz display
    drawDeckWave();
    drawDeckScope();
  }
  function startDeckDraw() { if (!deckRAF) deckDrawLoop(); }
  function stopDeckDraw()  { if (deckRAF) cancelAnimationFrame(deckRAF); deckRAF = 0; }

  if (fpWaveWrap && fpWave) {
    const waveTimeAt = (clientX) => {
      const r = fpWave.getBoundingClientRect();
      const frac = r.width > 0 ? (clientX - r.left) / r.width : 0;
      return Math.max(0, Math.min(1, frac)) * (filePlayer.getDuration?.() || 0);
    };
    const showScrub = () => { if (fpTime) fpTime.textContent = `${fmtClock(_scrubTime)} / ${fmtClock(filePlayer.getDuration())}`; };
    let wavePid = null;
    // Region editing on the waveform: grab an A/B handle (within ~8 px) to
    // move it, or shift-drag across the waveform to draw a fresh region.
    // A plain click/drag elsewhere still scrubs.
    const HANDLE_PX = 8;
    const handleAt = (clientX) => {
      const m = filePlayer.getMarks?.(), dur = filePlayer.getDuration?.() || 0;
      if (!m || dur <= 0) return null;
      const r = fpWave.getBoundingClientRect();
      const near = (t) => t >= 0 && Math.abs(r.left + (t / dur) * r.width - clientX) <= HANDLE_PX;
      if (near(m.b)) return 'b';
      if (near(m.a)) return 'a';
      return null;
    };
    fpWaveWrap.addEventListener('pointerdown', (e) => {
      if (!filePlayer.isReady?.()) return;
      const h = e.shiftKey ? null : handleAt(e.clientX);
      if (h || e.shiftKey) {
        const m = filePlayer.getMarks();
        const t = waveTimeAt(e.clientX);
        _regionDrag = {
          pid: e.pointerId, edge: h || 'b', origin: t,
          preview: h ? { ...m } : { a: t, b: t },
          fresh: !h,
        };
        try { fpWaveWrap.setPointerCapture(e.pointerId); } catch {}
        e.preventDefault();
        return;
      }
      wavePid = e.pointerId;
      _fpScrubbing = true;
      _scrubTime = waveTimeAt(e.clientX);
      showScrub();
      try { fpWaveWrap.setPointerCapture(e.pointerId); } catch {}
      e.preventDefault();
    });
    fpWaveWrap.addEventListener('pointermove', (e) => {
      if (_regionDrag && e.pointerId === _regionDrag.pid) {
        const t = waveTimeAt(e.clientX), d = _regionDrag;
        if (d.fresh) d.preview = { a: Math.min(d.origin, t), b: Math.max(d.origin, t) };
        else d.preview = { ...d.preview, [d.edge]: t };
        if (fpTime) fpTime.textContent = `${fmtClockMs(Math.max(0, d.preview.a))} – ${fmtClockMs(Math.max(0, d.preview.b >= 0 ? d.preview.b : filePlayer.getDuration()))}`;
        return;
      }
      if (!_regionDrag) {
        // Hint the handles with a resize cursor.
        fpWaveWrap.style.cursor = handleAt(e.clientX) ? 'col-resize' : '';
      }
      if (wavePid === null || e.pointerId !== wavePid) return;
      _scrubTime = waveTimeAt(e.clientX);
      showScrub();
    });
    const waveCommit = (e) => {
      if (_regionDrag && e.pointerId === _regionDrag.pid) {
        const d = _regionDrag;
        _regionDrag = null;
        try { fpWaveWrap.releasePointerCapture(e.pointerId); } catch {}
        const { a, b } = d.preview;
        if (filePlayer.setRegion(a, b) && d.fresh) { filePlayer.setLoop(true); settings.save(); }
        paintFilePlayer();
        return;
      }
      if (wavePid === null || e.pointerId !== wavePid) return;
      const t = _scrubTime;
      _scrubTime = -1; _fpScrubbing = false; wavePid = null;
      try { fpWaveWrap.releasePointerCapture(e.pointerId); } catch {}
      if (t >= 0) filePlayer.seek(t);
    };
    fpWaveWrap.addEventListener('pointerup', waveCommit);
    fpWaveWrap.addEventListener('pointercancel', waveCommit);
  }

  if (fpLevel && fpLevelVal) {
    const applyDeckLevel = (v) => {
      fpLevel.value = String(v);
      fpLevelVal.textContent = `${Math.round(v * 100)}%`;
      filePlayer.setLevel(v);
      settings.save();
      echo.log(`qualia.player.level(${fmtVal(v)})`, 'player.level');
    };
    fpLevel.addEventListener('input', () => applyDeckLevel(parseFloat(fpLevel.value)));
    // Double-click to reset to unity (100%) — same convention as the rig sliders.
    fpLevel.addEventListener('dblclick', () => applyDeckLevel(1));
  }

  // Restore persisted level + loop + mute, then paint the initial (empty) state.
  if (typeof stored.filePlayerLevel === 'number') {
    filePlayer.setLevel(stored.filePlayerLevel);
    if (fpLevel && fpLevelVal) {
      fpLevel.value = String(stored.filePlayerLevel);
      fpLevelVal.textContent = `${Math.round(stored.filePlayerLevel * 100)}%`;
    }
  }
  if (stored.filePlayerLoop) filePlayer.setLoop(true);
  if (stored.filePlayerMuted) filePlayer.setMuted(true);
  paintFilePlayer();

  // ── Deck panel: drag / open / close / persist ──────────────────────────────
  // The audio-file source lives in its own draggable window (like strudel/vox),
  // pulled out of the audio HUD card. makeDraggablePanel handles drag + resize +
  // viewport clamping + position persistence; open-state rides the settings snap.
  const repositionDeck = deckPanel ? makeDraggablePanel('deck', deckPanel) : () => {};
  const btnDeck      = document.getElementById('btn-deck');
  const btnDeckClose = document.getElementById('btn-deck-close');
  function setDeckOpen(open, persist = true) {
    if (!deckPanel) return;
    deckPanel.style.display = open ? '' : 'none';
    if (open) { repositionDeck(); startDeckDraw(); }   // waveform + scope rAF only while open
    else stopDeckDraw();
    if (btnDeck) btnDeck.classList.toggle('active', open);
    if (persist) settings.save();
  }
  btnDeck?.addEventListener('click', () => setDeckOpen(deckPanel?.style.display === 'none', true));
  btnDeckClose?.addEventListener('click', () => setDeckOpen(false, true));
  // Initial restore paints the DOM but must NOT settings.save() yet — later
  // session state (recWithPlay, …) isn't declared at this point.
  if (stored.deckOpen) setDeckOpen(true, false);
  else if (btnDeck) btnDeck.classList.toggle('active', false);

  // ── Pose smoothing slider (lives in audio card under sliders) ────────────
  const smoothInput = document.querySelector('[data-qp="pose-smooth"] input[type=range]');
  const smoothVal   = document.querySelector('[data-qp="pose-smooth"] .qp-val');
  if (smoothInput) {
    // Range and factory value come from pose-smooth.js, so the "reset" button
    // (which returns each slider to its defaultValue) follows the default too.
    smoothInput.max = String(SMOOTH_MAX);
    smoothInput.defaultValue = String(SMOOTH_DEFAULT);
    smoothInput.value = String(poseSmoothingValue);
    if (smoothVal) smoothVal.textContent = `${Math.round(poseSmoothingValue * 100)}%`;
    smoothInput.addEventListener('input', () => {
      poseSmoothingValue = parseFloat(smoothInput.value);
      pose.setSmoothing(poseSmoothingValue);
      if (smoothVal) smoothVal.textContent = `${Math.round(poseSmoothingValue * 100)}%`;
      echo.log(`qualia.pose.smoothing(${fmtVal(poseSmoothingValue)})`);
      settings.save();
    });
  }

  // ── Reactive de-jitter slider (audio card; global, all quales) ───────────
  const reactSmoothInput = document.querySelector('[data-qp="react-smooth"] input[type=range]');
  const reactSmoothVal   = document.querySelector('[data-qp="react-smooth"] .qp-val');
  if (reactSmoothInput) {
    reactSmoothInput.value = String(reactSmoothingValue);
    if (reactSmoothVal) reactSmoothVal.textContent = `${Math.round(reactSmoothingValue * 100)}%`;
    reactSmoothInput.addEventListener('input', () => {
      reactSmoothingValue = parseFloat(reactSmoothInput.value);
      core.setReactSmoothing(reactSmoothingValue);
      if (reactSmoothVal) reactSmoothVal.textContent = `${Math.round(reactSmoothingValue * 100)}%`;
      settings.save();
    });
  }
  // Pose threshold sliders.
  function wirePoseThresh(id, key) {
    const row = document.querySelector(`[data-qp="${id}"]`);
    if (!row) return;
    const input = row.querySelector('input[type=range]');
    const val   = row.querySelector('.qp-val');
    const initial = pose.getThresholds()[key];
    input.value = String(initial);
    val.textContent = initial.toFixed(2);
    // A threshold change rebuilds the pose model in the worker, so the label
    // follows the drag but the rebuild waits for the slider to settle (or be
    // released) — it used to fire on every tick of the drag.
    let settle = 0;
    const apply = async () => {
      clearTimeout(settle); settle = 0;
      const v = parseFloat(input.value);
      if (pose.getThresholds()[key] === v) return;
      await pose.setThresholds({ [key]: v });
      settings.save();
    };
    input.addEventListener('input', () => {
      const v = parseFloat(input.value);
      val.textContent = v.toFixed(2);
      echo.log(`qualia.pose.thresholds({ ${key}: ${fmtVal(v)} })`, `pose.thresholds:${key}`);
      clearTimeout(settle);
      settle = setTimeout(apply, 300);
    });
    input.addEventListener('change', apply);
  }
  wirePoseThresh('pose-detect',   'detect');
  wirePoseThresh('pose-presence', 'presence');
  wirePoseThresh('pose-track',    'track');
  // Linger
  const lingerRow = document.querySelector('[data-qp="pose-linger"]');
  if (lingerRow) {
    const input = lingerRow.querySelector('input[type=range]');
    const val   = lingerRow.querySelector('.qp-val');
    if (typeof stored.poseLingerMs === 'number') {
      input.value = String(stored.poseLingerMs);
      pose.setLingerMs(stored.poseLingerMs);
    }
    val.textContent = `${parseInt(input.value, 10)}ms`;
    input.addEventListener('input', () => {
      const v = parseInt(input.value, 10);
      val.textContent = `${v}ms`;
      pose.setLingerMs(v);
      echo.log(`qualia.pose.linger(${v})`);
      settings.save();
    });
  }

  // ── Pose scale — resize the tracked skeleton about the centre of the screen.
  // A close camera puts the body outside the frame; this pulls the whole figure
  // back into the composition without touching the lens. Double-click resets to
  // 1.00× via the delegated slider handler (markup `value="1"`).
  const poseScaleRow = document.querySelector('[data-qp="pose-scale"]');
  const poseScaleInput = poseScaleRow?.querySelector('input[type=range]') || null;
  const poseScaleVal   = poseScaleRow?.querySelector('.qp-val') || null;
  function paintPoseScale() {
    if (poseScaleInput) poseScaleInput.value = String(pose.getScale());
    if (poseScaleVal) poseScaleVal.textContent = `${pose.getScale().toFixed(2)}×`;
  }
  if (poseScaleRow) {
    if (typeof stored.poseScale === 'number') pose.setScale(stored.poseScale);
    paintPoseScale();
    poseScaleInput.addEventListener('input', () => {
      pose.setScale(parseFloat(poseScaleInput.value));
      if (poseScaleVal) poseScaleVal.textContent = `${pose.getScale().toFixed(2)}×`;
      echo.log(`qualia.pose.scale(${fmtVal(pose.getScale())})`);
      settings.save();
    });
  }

  // ── Pose position — shift the tracked skeleton across / up the screen
  // (applied after scale, in screen terms so mirror never flips "left").
  // Parks the figure off-centre — say, beside a projected visual — without
  // moving the camera. Double-click resets to 0 (markup `value="0"`).
  const poseOffsetRows = [
    { axis: 'x', row: document.querySelector('[data-qp="pose-offset-x"]'),
      get: () => pose.getOffsetX(), set: (v) => pose.setOffsetX(v), fn: 'offsetX' },
    { axis: 'y', row: document.querySelector('[data-qp="pose-offset-y"]'),
      get: () => pose.getOffsetY(), set: (v) => pose.setOffsetY(v), fn: 'offsetY' },
  ].map((r) => ({ ...r,
    input: r.row?.querySelector('input[type=range]') || null,
    val:   r.row?.querySelector('.qp-val') || null }));
  const fmtOffset = (v) => `${v > 0 ? '+' : ''}${Math.round(v * 100)}%`;
  function paintPoseOffset() {
    for (const r of poseOffsetRows) {
      if (r.input) r.input.value = String(r.get());
      if (r.val) r.val.textContent = fmtOffset(r.get());
    }
  }
  if (typeof stored.poseOffsetX === 'number') pose.setOffsetX(stored.poseOffsetX);
  if (typeof stored.poseOffsetY === 'number') pose.setOffsetY(stored.poseOffsetY);
  paintPoseOffset();
  for (const r of poseOffsetRows) {
    if (!r.input) continue;
    r.input.addEventListener('input', () => {
      r.set(parseFloat(r.input.value));
      if (r.val) r.val.textContent = fmtOffset(r.get());
      echo.log(`qualia.pose.${r.fn}(${fmtVal(r.get())})`);
      settings.save();
    });
  }

  // ── Pose detect FPS — independent of the viz cap (pose has its own throttle).
  // Lower = less main-thread inference cost; also a deliberate slow-tracking
  // look while the visualizer runs at full rate.
  const poseFpsRow = document.querySelector('[data-qp="pose-fps"]');
  if (poseFpsRow) {
    const input = poseFpsRow.querySelector('input[type=range]');
    const val   = poseFpsRow.querySelector('.qp-val');
    if (typeof stored.poseFps === 'number') pose.setDetectFps(stored.poseFps);
    const cur = pose.getDetectFps();
    input.value = String(cur);
    val.textContent = `${cur}fps`;
    input.addEventListener('input', () => {
      pose.setDetectFps(parseInt(input.value, 10));
      val.textContent = `${pose.getDetectFps()}fps`;
      echo.log(`qualia.pose.fps(${pose.getDetectFps()})`);
      settings.save();
    });
  }

  // ── Pose model quality (lite / full / heavy) ─────────────────────────────
  // Restored above, before the camera starts, so the first landmarker build
  // already loads the chosen model. Changing it mid-set rebuilds the
  // landmarker — one model fetch + init; linger holds the pose through the
  // gap.
  const poseModelSelect = document.getElementById('pose-model-select');
  if (poseModelSelect) {
    poseModelSelect.value = pose.getModelQuality();
    poseModelSelect.addEventListener('change', async () => {
      echo.log(`qualia.pose.model('${poseModelSelect.value}')`);
      await pose.setModelQuality(poseModelSelect.value);
      poseModelSelect.value = pose.getModelQuality();   // snap back if rejected
      settings.save();
    });
  }

  // Repaint the pose-card sliders + low-light rows from the pose engine's
  // current values — used by dark-stage (which changes several at once) and
  // the code-API setters, so UI and engine can't drift.
  function syncPoseTuningUI() {
    const paint = (sel, v, text) => {
      const row = document.querySelector(`[data-qp="${sel}"]`);
      const input = row?.querySelector('input[type=range]');
      const val   = row?.querySelector('.qp-val');
      if (input) input.value = String(v);
      if (val) val.textContent = text;
    };
    poseSmoothingValue = pose.getSmoothing();
    paint('pose-smooth', poseSmoothingValue, `${Math.round(poseSmoothingValue * 100)}%`);
    paint('pose-linger', pose.getLingerMs(), `${pose.getLingerMs()}ms`);
    paint('pose-fps',    pose.getDetectFps(), `${pose.getDetectFps()}fps`);
    const th = pose.getThresholds();
    paint('pose-detect',   th.detect,   (+th.detect).toFixed(2));
    paint('pose-presence', th.presence, (+th.presence).toFixed(2));
    paint('pose-track',    th.track,    (+th.track).toFixed(2));
    const pm = document.getElementById('pose-max');
    if (pm) pm.value = String(pose.getNumPoses());
    if (poseModelSelect) poseModelSelect.value = pose.getModelQuality();
    paintLowLight();
  }

  // ── Dark stage — one-switch low-light hardening ──────────────────────────
  // Longer linger + heavier smoothing mask the dropouts a dark stage causes;
  // a slower detect rate gives smoothing a calmer stream to settle; auto
  // low-light boost lifts what the detector sees. Thresholds are left alone —
  // they already default to 0.05, effectively the floor. Previous values are
  // stored (and persisted) so off = exactly where you were.
  // The full model is markedly more robust than lite on dark / low-contrast
  // stages; 12fps keeps its ~2-3× cost comfortable on a phone (worker CPU).
  // smoothing is a floor, not a target: dark stage never makes the skeleton
  // twitchier than the performer already had it (it used to set 0.7 outright,
  // which with the default now at 1 would have been a step down).
  const DARK_STAGE_PRESET = { lingerMs: 1600, smoothing: 1.3, fps: 12, model: 'full' };
  const btnDarkStage = document.getElementById('btn-dark-stage');
  function paintDarkStage() {
    btnDarkStage?.classList.toggle('active', darkStageOn);
    if (btnDarkStage) btnDarkStage.textContent = darkStageOn ? 'on' : 'off';
  }
  function setDarkStage(on) {
    on = !!on;
    if (on === darkStageOn) return;
    darkStageOn = on;
    if (on) {
      darkStagePrev = {
        lingerMs:  pose.getLingerMs(),
        smoothing: pose.getSmoothing(),
        fps:       pose.getDetectFps(),
        lowLight:  pose.getLowLight(),
        model:     pose.getModelQuality(),
      };
      // Only step UP to full — never downgrade someone already on heavy.
      if (pose.getModelQuality() === 'lite') pose.setModelQuality(DARK_STAGE_PRESET.model);
      pose.setLingerMs(DARK_STAGE_PRESET.lingerMs);
      pose.setSmoothing(Math.max(pose.getSmoothing(), DARK_STAGE_PRESET.smoothing));
      pose.setDetectFps(DARK_STAGE_PRESET.fps);
      pose.setLowLight({ auto: true });
    } else {
      const p = darkStagePrev || {};
      pose.setLingerMs(typeof p.lingerMs === 'number' ? p.lingerMs : 800);
      pose.setSmoothing(typeof p.smoothing === 'number' ? p.smoothing : SMOOTH_DEFAULT);
      pose.setDetectFps(typeof p.fps === 'number' ? p.fps : 15);
      pose.setLowLight(p.lowLight || { auto: false });
      if (typeof p.model === 'string') pose.setModelQuality(p.model);
      darkStagePrev = null;
    }
    syncPoseTuningUI();
    paintDarkStage();
    settings.save();
  }
  btnDarkStage?.addEventListener('click', () => {
    echo.log(`qualia.pose.darkStage(${!darkStageOn})`);
    setDarkStage(!darkStageOn);
  });
  // Restored state: the individual knob values persisted alongside the flag,
  // so only the button needs painting — no re-apply.
  paintDarkStage();

  // ── Pose defaults reset — every pose-card control back to factory ────────
  // Dark stage drops first (it would otherwise "restore" its stored previous
  // values over the defaults applied below). Sliders reset through the same
  // path as a double-click: back to the markup `value=` default, re-
  // dispatching `input` so each row's own listener does the real work
  // (engine, label, persistence) — no second copy of the default values.
  function resetPoseDefaults() {
    setDarkStage(false);
    poseCard?.querySelectorAll('.qp-row input[type="range"]').forEach((input) => {
      const reset = input.dataset.reset ?? input.defaultValue;
      if (reset == null || reset === '') return;
      // Always dispatch, even when the slider already reads the default —
      // code-API setters (qualia.pose.thresholds etc.) move the engine
      // without repainting these sliders, so the DOM is not proof the
      // engine is at the default. The listeners are idempotent.
      input.value = String(reset);
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    pose.setModelQuality('lite');
    if (poseModelSelect) poseModelSelect.value = 'lite';
    // The card's toggles and the max-poses picker, which the slider sweep
    // above doesn't reach: night boost off (the camera card's manual boost
    // amount is the camera reset's), max poses 3, horns "needs body" on.
    pose.setLowLight({ auto: false });
    paintLowLight();
    pose.setNumPoses(3)?.catch?.(() => {});
    if (posesSelect) posesSelect.value = '3';
    patchHornsConfig({ needsBody: HORNS_DEFAULTS.needsBody });
    syncHornsCard();
    settings.save();
  }
  document.getElementById('btn-pose-defaults')?.addEventListener('click', () => {
    echo.log('qualia.pose.reset()');
    resetPoseDefaults();
  });

  // ── Live confidence + boost-gain readouts ────────────────────────────────
  // person.confidence (mean landmark visibility) was always computed but
  // never shown; it's the number that makes lighting/exposure tuning at
  // soundcheck empirical. A slow interval gated on the cards being open —
  // this is a diagnostics readout, not a render-loop consumer.
  const poseConfVal  = document.getElementById('pose-conf-val');
  const camLLGainVal = document.getElementById('cam-lowlight-gain');
  const poseNightGain = document.getElementById('pose-night-gain');
  setInterval(() => {
    if (poseConfVal && poseCard && poseCard.style.display !== 'none'
        && !poseCard.classList.contains('collapsed')) {
      const people = core.field.pose.people;
      poseConfVal.textContent = people.length
        ? people.map(p => `${Math.round((p.confidence || 0) * 100)}%`).join(' · ')
        : '—';
    }
    // Auto / night boost readout, in words first: how bright the room looks
    // to the camera, then how much auto lifts a mid-grey to compensate. The
    // number tracks the room (light, camera exposure, what's in frame) and
    // settles over a few seconds, so the word is the thing to read.
    // "rescue" = pose lost the body and its stronger recovery lift has taken
    // over for a moment (pose.js steerRescue).
    const boostText = () => {
      if (pose.isRescuing?.()) return 'rescue lift';
      if (!pose.getLowLight().auto) return '';
      const room = pose.getLowLightRoom?.();
      if (room == null) return 'metering…';
      const word = room < 0.1 ? 'very dark' : room < 0.24 ? 'dark' : room < 0.4 ? 'dim' : 'bright';
      const g = pose.getLowLightGain();
      return g < 1.1 ? `${word} · no lift` : `${word} · ${g.toFixed(1)}× lift`;
    };
    if (poseNightGain && poseCard && poseCard.style.display !== 'none'
        && !poseCard.classList.contains('collapsed')) {
      poseNightGain.textContent = boostText();
    }
    if (camLLGainVal && cameraCard && cameraCard.style.display !== 'none'
        && !cameraCard.classList.contains('collapsed')) {
      camLLGainVal.textContent = boostText() || 'metering…';
    }
  }, 300);

  // ── Viz render FPS cap (diag card). Slider 61 = uncapped ("max"); 1..60
  // caps the visual frame rate. Frees the main thread (Strudel timing + UI on
  // Windows) and doubles as a slow-mo / strobe aesthetic. Audio + reactivity
  // are unaffected (see core.frame()).
  const vizFpsRow = document.querySelector('[data-qp="viz-fps"]');
  if (vizFpsRow) {
    const input = vizFpsRow.querySelector('input[type=range]');
    const val   = vizFpsRow.querySelector('.qp-val');
    const toFps   = sv  => (sv >= 61 ? 0 : sv);          // slider → fps (0 = uncapped)
    const fromFps = fps => (fps > 0 ? Math.min(60, fps) : 61);
    const label   = fps => (fps > 0 ? `${fps}fps` : 'max');
    const initFps = (typeof stored.vizFps === 'number') ? stored.vizFps : 0;
    core.setMaxFps(initFps);
    input.value = String(fromFps(initFps));
    val.textContent = label(initFps);
    input.addEventListener('input', () => {
      const fps = toFps(parseInt(input.value, 10));
      core.setMaxFps(fps);
      val.textContent = label(fps);
      settings.save();
    });
  }

  // ── Card collapse toggles ─────────────────────────────────────────────────
  // Restore prior collapse state. The audio + pose cards default to
  // `collapsed`; the params card defaults to expanded. Only override when
  // a stored value exists so first-time visitors get the curated default.
  if (typeof stored.audioCollapsed === 'boolean') {
    audioCard.classList.toggle('collapsed', stored.audioCollapsed);
  }
  if (poseCard && typeof stored.poseCollapsed === 'boolean') {
    poseCard.classList.toggle('collapsed', stored.poseCollapsed);
  }
  const diagCardEl = document.getElementById('diag-card');
  if (diagCardEl && typeof stored.diagCollapsed === 'boolean') {
    diagCardEl.classList.toggle('collapsed', stored.diagCollapsed);
  }
  const fxCardEl = document.getElementById('fx-card');
  if (fxCardEl && typeof stored.paramsCollapsed === 'boolean') {
    fxCardEl.classList.toggle('collapsed', stored.paramsCollapsed);
  }
  const qualemCardEl = document.getElementById('qualem-card');
  if (qualemCardEl && typeof stored.qualemCollapsed === 'boolean') {
    qualemCardEl.classList.toggle('collapsed', stored.qualemCollapsed);
  }
  // Pose card visibility tracks the pose source — only shown when pose is on.
  function syncPoseCardVisibility() {
    if (!poseCard) return;
    const on = poseSelect.value !== 'off';
    poseCard.style.display = on ? '' : 'none';
  }
  syncPoseCardVisibility();
  // On touch / narrow viewports we want accordion semantics — opening one
  // card collapses its siblings — because vertical space is at a premium.
  // Desktop with a wide viewport keeps the existing free-stack behavior so
  // power users can have audio + pose + params all open at once. Detection
  // uses pointer: coarse OR width <= 768px, matching the mobile media query
  // above. Re-evaluated on each click so flipping the device into landscape
  // doesn't get stuck in the wrong mode.
  // Accordion semantics (one card open at a time) now apply at ALL viewport
  // sizes — the bottom tab bar is the panel nav on desktop too now, matching mobile.
  const ACCORDION_MQ = { matches: true };
  document.querySelectorAll('[data-toggle]').forEach(h => {
    h.addEventListener('click', (e) => {
      if (e.target.closest('button, input, select')) return;
      const card = document.getElementById(h.dataset.toggle);
      if (!card) return;
      const wasCollapsed = card.classList.contains('collapsed');
      card.classList.toggle('collapsed');
      // Just expanded a card on mobile? Collapse its siblings inside the
      // panel stack so the resulting tower still fits the viewport.
      if (wasCollapsed && ACCORDION_MQ.matches) {
        document.querySelectorAll('#panel-stack > .qp-card').forEach(other => {
          if (other !== card) other.classList.add('collapsed');
        });
      }
      settings.save();
    });
  });

  // ── Reset panel layout (recover a lost/off-screen panel) ─────────────────
  // Moving between displays can strand a dragged panel off-screen; this snaps
  // every floating panel back to its default position + size. Settings are
  // untouched — geometry only. stopPropagation so the diag card stays open.
  document.getElementById('btn-reset-panels')?.addEventListener('click', (ev) => {
    ev.stopPropagation();
    resetAllPanelPositions();
  });

  // ── Reset-all (escape hatch for stuck state) ─────────────────────────────
  // Tucked into the diagnostics card so it's not in the casual-user flow,
  // but reachable when something's wedged. Wipes every voidstar.qualia.*
  // localStorage key, every CacheStorage cache (the SW + any Strudel
  // off-main-thread caches), and unregisters the service worker — then
  // hard-reloads. Effectively a factory reset for the qualia tab.
  //
  // The cache + service-worker half only runs when the site actually answers.
  // Those caches ARE the app when there is no network: wiping them on a venue
  // with dead wifi turned "something's wedged" into a blank page with no way
  // back until the laptop was online again. Offline, only the settings go.
  async function originReachable() {
    if (navigator.onLine === false) return false;
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), 4000);
    try {
      // HEAD, not GET: the service worker only answers GETs, so this reaches
      // the network or fails — it can't be satisfied from a cache.
      const res = await fetch(location.pathname, { method: 'HEAD', cache: 'no-store', signal: ctl.signal });
      return res.ok;
    } catch {
      return false;
    } finally {
      clearTimeout(timer);
    }
  }
  document.getElementById('btn-reset-all')?.addEventListener('click', async (ev) => {
    // Stop the click bubbling to the qp-head data-toggle handler so the
    // card doesn't snap shut underneath the confirm dialog.
    ev.stopPropagation();
    const ok = confirm('Reset qualia: clear all settings + cached assets and reload?');
    if (!ok) return;
    const online = await originReachable();
    if (!online && !confirm(
      'No connection to the site right now.\n\n' +
      'Settings will be reset, but the offline copy of the app is kept — clearing it now ' +
      'would leave a blank page until you are back online.\n\nReset settings and reload?'
    )) return;
    try {
      for (const k of Object.keys(localStorage)) {
        if (k.startsWith('voidstar.qualia')) localStorage.removeItem(k);
      }
    } catch {}
    if (online) {
      try {
        if ('caches' in window) {
          const names = await caches.keys();
          await Promise.all(names.map(n => caches.delete(n)));
        }
      } catch {}
      try {
        if ('serviceWorker' in navigator) {
          const regs = await navigator.serviceWorker.getRegistrations();
          await Promise.all(regs.map(r => r.unregister()));
        }
      } catch {}
    }
    location.reload();
  });

  // ── Topbar group popovers ────────────────────────────────────────────────
  // Each `.qg-group` is a trigger button + a popover holding the original
  // controls (camera / pose / layers / post / auto). The popover shows on
  // trigger click, hides on outside click, swaps when another trigger is
  // pressed. A MutationObserver mirrors descendant .active state onto the
  // trigger so the user can see at a glance which groups have something on.
  const groupEls = document.querySelectorAll('.qg-group');
  function closeAllGroupsExcept(except) {
    groupEls.forEach(g => {
      if (g === except) return;
      if (g.classList.contains('open')) {
        g.classList.remove('open');
        const trig = g.querySelector('.qg-trigger');
        trig?.setAttribute('aria-expanded', 'false');
      }
    });
  }
  // Same query as the CSS mobile-drawer variant — in drawer mode the popover
  // is fully positioned/sized by CSS and must not get an inline max-height.
  const POPOVER_DRAWER_MQ = window.matchMedia('(max-width: 768px), (pointer: coarse)');
  function repositionPopover(group) {
    const pop = group.querySelector('.qg-popover');
    if (!pop) return;
    pop.classList.remove('right-aligned');
    pop.style.maxHeight = '';
    // After a frame so getBoundingClientRect reflects the displayed size.
    requestAnimationFrame(() => {
      const r = pop.getBoundingClientRect();
      if (r.right > window.innerWidth - 4) pop.classList.add('right-aligned');
      // Clamp height to the REAL space below the trigger. The CSS fallback
      // assumes a one-row topbar (--topbar-h), so with a wrapped topbar (or
      // any low-sitting trigger) the popover's bottom ran past the viewport —
      // those controls were unreachable even by scrolling, since the scroll
      // area itself extended off screen.
      if (!POPOVER_DRAWER_MQ.matches) {
        pop.style.maxHeight = Math.max(120, window.innerHeight - r.top - 8) + 'px';
      }
    });
  }
  // Keep an open popover on screen through window resizes / topbar rewraps.
  window.addEventListener('resize', () => {
    document.querySelectorAll('.qg-group.open').forEach(g => repositionPopover(g));
  });
  // Topbar groups whose drawer mirrors a bottom-stack card. Opening the
  // popover also expands the matching card (and accordion-collapses the
  // others on mobile); opening a tab from #panel-tabs reciprocally opens
  // the popover. Keeps the user from hunting in two places when "camera"
  // / "pose" settings are split between the topbar and the params HUD.
  const LINKED_CARDS = { camera: 'camera-card', pose: 'pose-card' };
  function expandLinkedCard(groupKey) {
    const cardId = LINKED_CARDS[groupKey];
    if (!cardId) return;
    const card = document.getElementById(cardId);
    if (!card || card.style.display === 'none') return;
    card.classList.remove('collapsed');
    if (ACCORDION_MQ.matches) {
      document.querySelectorAll('#panel-stack > .qp-card').forEach(c => {
        if (c.id !== cardId) c.classList.add('collapsed');
      });
    }
    settings.save();
  }
  function openLinkedGroup(cardId) {
    const groupKey = Object.keys(LINKED_CARDS).find(k => LINKED_CARDS[k] === cardId);
    if (!groupKey) return;
    const group = document.querySelector(`.qg-group[data-group="${groupKey}"]`);
    if (!group || group.classList.contains('open')) return;
    closeAllGroupsExcept(group);
    group.classList.add('open');
    const trig = group.querySelector('.qg-trigger');
    trig?.setAttribute('aria-expanded', 'true');
    repositionPopover(group);
  }

  groupEls.forEach(group => {
    const trigger = group.querySelector('.qg-trigger');
    if (!trigger) return;
    trigger.addEventListener('click', (ev) => {
      ev.stopPropagation();
      const wasOpen = group.classList.contains('open');
      closeAllGroupsExcept(wasOpen ? null : group);
      group.classList.toggle('open', !wasOpen);
      trigger.setAttribute('aria-expanded', String(!wasOpen));
      if (!wasOpen) {
        repositionPopover(group);
        expandLinkedCard(group.dataset.group);
      }
    });
  });

  // Per-group "is anything actually on?" predicates power the trigger dot.
  // Earlier the dot mirrored any descendant with .active, but several
  // buttons start with class="active" by default (mirror, skeleton,
  // sparks, aura, ripples) — so the dot was lit even when the underlying
  // feature was off. Hardcoding the meaningful check per group is a few
  // lines and fixes the misleading display.
  function refreshGroupActiveDots() {
    const checks = {
      camera: () => poseSelect.value === 'camera' || splitMode !== 'off',
      // Pose group now also houses the audio-driven overlays (sparks /
      // aura) — light the dot whenever any of its controls is engaged,
      // not just when the camera-pose source is on.
      pose:   () => poseSelect.value === 'camera'
                 || overlay.getOption('sparks')
                 || overlay.getOption('aura'),
      layers: () => overlay.getOption('ripples'),
      post:   () => glitchModes.ascii  !== 'off'
                 || glitchModes.mosh   !== 'off'
                 || glitchModes.edge   !== 'off'
                 || glitchModes.stitch !== 'off'
                 || glitchModes.voxel  !== 'off',
      // Auto group now owns auto-phase too; either an auto-cycle or an
      // auto-phase being scheduled lights the dot.
      auto:   () => autoCycleSeconds > 0 || autoPhaseSeconds > 0,
      audio:  () => audio.isEnabled(),
    };
    document.querySelectorAll('.qg-group').forEach(g => {
      const key = g.dataset.group;
      const trigger = g.querySelector('.qg-trigger');
      if (!trigger) return;
      const fn = checks[key];
      const on = fn ? !!fn() : false;
      trigger.classList.toggle('qg-has-active', on);
    });
  }
  // Initial paint runs after the rest of init finishes wiring; call it
  // once boot completes via the same path that sets up the auto-boot.
  // For now, expose as a trailing window.requestAnimationFrame.
  requestAnimationFrame(() => { try { refreshGroupActiveDots(); } catch {} });
  // Outside click closes any open popover. Pointerdown (capture) so a
  // gesture handler that stops propagation later doesn't shield us.
  document.addEventListener('pointerdown', (ev) => {
    if (ev.target.closest?.('.qg-group')) return;
    closeAllGroupsExcept(null);
  }, true);
  // Escape closes too.
  window.addEventListener('keydown', (ev) => {
    if (ev.key === 'Escape') closeAllGroupsExcept(null);
  });

  // ── Double-click any slider (or its value/label) to reset — Reaper-style ──
  // One delegated handler covers every range input in the app (fx params, mod
  // weights, audio/pose/viz cards, future sliders). The reset target is the
  // slider's `data-reset` (mod weights → unity 1) or its `value=` attribute
  // captured at creation (`defaultValue` = the spec/markup default; live edits
  // only touch the .value PROPERTY, so this stays the original default). We
  // re-dispatch a bubbling `input` so each slider's existing listener does the
  // real work (state, label, field.params, persistence) through the normal path.
  // The element under a dblclick can vanish mid-gesture — the camera preview
  // cycling full → hidden goes pointer-events:none on the second tap's
  // pointerup, BEFORE the browser dispatches the dblclick — so a fresh
  // hit-test at dblclick time lies (elementFromPoint sails through to the
  // canvas and zen toggles alongside the cam cycle). Remember where the
  // initiating press landed and let the zen branch below consult that too.
  let pressBeganInUiZone = false;
  document.addEventListener('pointerdown', (ev) => {
    pressBeganInUiZone = pointInUiZone(ev.clientX, ev.clientY);
  }, true);

  document.addEventListener('dblclick', (ev) => {
    const t = ev.target;
    if (!t || typeof t.closest !== 'function') return;
    let input = t.closest('input[type="range"]');
    if (!input) {
      // Also reset when the label / value beside a slider is double-clicked
      // (.qp-row = fx & card params; .rig-ctl = rig channel-strip stages).
      const row = t.closest('.qp-row, .rig-ctl');
      if (row) input = row.querySelector('input[type="range"]');
    }
    if (input) {
      const reset = input.dataset.reset ?? input.defaultValue;
      if (reset == null || reset === '') return;
      ev.preventDefault();                       // suppress text-selection on the value/label
      if (input.value === String(reset)) return; // already at default — nothing to do
      input.value = String(reset);
      input.dispatchEvent(new Event('input', { bubbles: true }));
      return;
    }
    // Not a slider → double-click on the empty visualizer background toggles
    // zen mode. This is the desktop twin of the mobile double-tap-canvas
    // gesture; both give a one-move way in and out of the chrome-free view.
    // Ignore double-clicks that land on any HUD surface or interactive control
    // so it can't fire while the user is working a panel. (pointInUiZone is a
    // hoisted function declaration further down.) Also bail when the press
    // BEGAN on a UI surface even if that surface is gone by now — see the
    // pointerdown listener above.
    if (pressBeganInUiZone || pointInUiZone(ev.clientX, ev.clientY)) return;
    if (t.closest('button, a, select, input, textarea, label, .ctrl-btn, .qp-toggle, [role="button"], [role="menu"], [role="dialog"]')) return;
    setZen(!core.isZen());
  });

  // ── Bottom-left panel tab bar (mobile only) ──────────────────────────────
  // The tab bar enforces accordion semantics on touch/narrow viewports:
  // exactly one card open at a time, with tabs as the discovery mechanism.
  // Cards keep their existing per-header collapse buttons too — tapping a
  // tab is shorthand for "expand this and collapse the others". The bar
  // hides on desktop (CSS media query); the JS just keeps tab state in
  // sync with whichever cards are visible + currently expanded.
  const panelTabs = document.getElementById('panel-tabs');
  if (panelTabs) {
    function refreshPanelTabs() {
      panelTabs.querySelectorAll('.qp-tab').forEach(btn => {
        const card = document.getElementById(btn.dataset.card);
        if (!card) { btn.style.display = 'none'; return; }
        // Hide tabs whose underlying card is currently display:none (e.g.
        // mosh / edge / camera cards that only surface when their feature
        // is on). Empty container is meaningless to switch to.
        const cardHidden = card.style.display === 'none';
        btn.style.display = cardHidden ? 'none' : '';
        btn.classList.toggle('active', !cardHidden && !card.classList.contains('collapsed'));
      });
    }
    panelTabs.addEventListener('click', (ev) => {
      const btn = ev.target.closest('.qp-tab');
      if (!btn) return;
      const cardId = btn.dataset.card;
      const target = document.getElementById(cardId);
      if (!target) return;
      // Tapping the already-active tab dismisses the panel (collapse all);
      // tapping any other tab expands that card and collapses siblings.
      // The "all collapsed" state is fine on mobile — the CSS rule
      // hides collapsed cards entirely, so the panel-stack vanishes and
      // the fx canvas is fully unobstructed until the next tap.
      const isActive = !target.classList.contains('collapsed');
      if (isActive) {
        target.classList.add('collapsed');
      } else {
        document.querySelectorAll('#panel-stack > .qp-card').forEach(c => {
          c.classList.toggle('collapsed', c.id !== cardId);
        });
        // Mirror the open into the topbar popover for linked groups so
        // the camera / pose controls in both places surface together.
        openLinkedGroup(cardId);
      }
      refreshPanelTabs();
      settings.save();
    });
    // Watch each card for class/style changes so the tab bar mirrors live
    // visibility + expand state. Cheap — observers fire only on attribute
    // changes, not every frame.
    if (typeof MutationObserver !== 'undefined') {
      const obs = new MutationObserver(refreshPanelTabs);
      document.querySelectorAll('#panel-stack > .qp-card').forEach(c => {
        obs.observe(c, { attributes: true, attributeFilter: ['class', 'style'] });
      });
    }
    refreshPanelTabs();
  }

  // Expose the live topbar height as a CSS var so #panel-stack and
  // #strudel-panel can size themselves relative to it instead of guessing.
  // The topbar is column-flex with a wrapping control row so its height
  // depends on viewport width (number of wrap rows). ResizeObserver is the
  // cheap way to keep --topbar-h current. --tabs-h does the same for the
  // mobile-only panel tab bar so #panel-stack lifts to clear it without
  // hard-coding the height.
  const setTopbarVar = () => {
    const h = topbarEl.getBoundingClientRect().height;
    if (h > 0) document.documentElement.style.setProperty('--topbar-h', `${h}px`);
  };
  // Publish the width of the pinned blackout/fullscreen/zen trio so the title
  // row can reserve exactly that much space on its right (see the
  // #topbar-titlerow padding-right calc). The trio is absolutely positioned in
  // the corner, so it doesn't reserve its own flow space; a fixed reserve used
  // to guess wrong and let the trio overlap the rec button on wide-font themes
  // (VT323 phosphor/amber, win95). Re-measured whenever it resizes — including
  // when a theme swap or a late webfont load changes the glyph widths.
  const pinnedEl = document.getElementById('topbar-corner-pinned');
  const setPinVar = () => {
    if (!pinnedEl) return;
    const w = pinnedEl.getBoundingClientRect().width;
    if (w > 0) document.documentElement.style.setProperty('--topbar-pin-w', `${w}px`);
  };
  const setTabsVar = () => {
    if (!panelTabs) return;
    // getBoundingClientRect returns 0 while the bar is display:none on
    // desktop; in that case we want the var to be 0 so #panel-stack reclaims
    // the bottom margin instead of leaving a phantom gap.
    const cs = window.getComputedStyle(panelTabs);
    const h = cs.display === 'none' ? 0 : panelTabs.getBoundingClientRect().height;
    document.documentElement.style.setProperty('--tabs-h', `${h}px`);
  };
  setTopbarVar();
  setTabsVar();
  setPinVar();
  if (typeof ResizeObserver !== 'undefined') {
    new ResizeObserver(setTopbarVar).observe(topbarEl);
    if (panelTabs) new ResizeObserver(setTabsVar).observe(panelTabs);
    if (pinnedEl) new ResizeObserver(setPinVar).observe(pinnedEl);
  } else {
    window.addEventListener('resize', () => { setTopbarVar(); setTabsVar(); setPinVar(); });
  }
  // Media-query change (rotating the phone, resizing a touch laptop) flips
  // the display:none toggle on the tab bar — ResizeObserver doesn't fire
  // for display changes, so listen here too.
  window.matchMedia('(max-width: 768px), (pointer: coarse)')
    .addEventListener?.('change', setTabsVar);

  // ── Lens gap ────────────────────────────────────────────────────────────
  // A clip-on wide-angle lens over the laptop's built-in camera hangs down
  // over the centre of the topbar. The camera card's "lens gap" slider reserves
  // that band: CSS caps the title row's two halves (body.lens-gap +
  // --lens-gap), and here a spacer goes into the control row in front of the
  // first chip that would land under the lens, pushing it and the rest clear.
  // First row only — a wrapped second row sits below the lens. Per-device
  // (the lens is hardware), so it has its own key rather than riding the
  // synced settings blob.
  const LENS_GAP_KEY = 'voidstar.qualia.lensGap';
  const lensRow    = document.getElementById('topbar-right');
  const lensGapRow = document.querySelector('[data-qp="cam-lens-gap"]');
  const lensSpacer = document.createElement('span');
  lensSpacer.id = 'lens-gap-spacer';
  lensSpacer.setAttribute('aria-hidden', 'true');
  let lensGap = 0;
  try { lensGap = Math.max(0, parseInt(localStorage.getItem(LENS_GAP_KEY), 10) || 0); } catch {}
  let _lensRaf = 0;
  function layoutLensGap() {
    _lensRaf = 0;
    if (!lensRow) return;
    lensSpacer.style.display = 'none';      // measure the row as if ungapped
    if (!lensGap) { lensSpacer.remove(); return; }
    const zl = window.innerWidth / 2 - lensGap / 2;
    const zr = zl + lensGap;
    let rowTop = null, hit = null, hitLeft = 0;
    for (const el of lensRow.children) {
      if (el === lensSpacer) continue;
      const r = el.getBoundingClientRect();
      if (!r.width) continue;               // display:none chips
      if (rowTop === null) rowTop = r.top;
      else if (r.top > rowTop + r.height / 2) break;   // wrapped — past row one
      if (r.right > zl) { if (r.left < zr) { hit = el; hitLeft = r.left; } break; }
    }
    if (!hit) { lensSpacer.remove(); return; }
    if (lensSpacer.nextSibling !== hit) lensRow.insertBefore(lensSpacer, hit);
    lensSpacer.style.width = `${Math.ceil(zr - hitLeft)}px`;
    lensSpacer.style.display = '';
  }
  const queueLensGap = () => { if (!_lensRaf) _lensRaf = requestAnimationFrame(layoutLensGap); };
  function setLensGap(px, persist = true) {
    lensGap = Math.max(0, Math.round(px) || 0);
    document.body.classList.toggle('lens-gap', lensGap > 0);
    document.documentElement.style.setProperty('--lens-gap', `${lensGap}px`);
    const input = lensGapRow?.querySelector('input[type=range]');
    const val   = lensGapRow?.querySelector('.qp-val');
    if (input) input.value = String(lensGap);
    if (val) val.textContent = lensGap ? `${lensGap}px` : 'off';
    if (persist) { try { localStorage.setItem(LENS_GAP_KEY, String(lensGap)); } catch {} }
    queueLensGap();
  }
  lensGapRow?.querySelector('input[type=range]')
    ?.addEventListener('input', e => setLensGap(parseInt(e.target.value, 10)));
  setLensGap(lensGap, false);
  window.addEventListener('resize', queueLensGap);
  if (lensRow && typeof ResizeObserver !== 'undefined') {
    // Chip widths move with theme fonts and late webfont loads.
    const ro = new ResizeObserver(queueLensGap);
    for (const el of lensRow.children) ro.observe(el);
  }

  // ── Audio source mode (off / mic / mix / all) ──────────────────────────
  // The button is a 4-state selector matching real-world usage:
  //   off → audio-panel mic stopped, audio.setSourceFilter([])
  //   mic → audio-panel mic running, filter ['mic']  (its own casual input)
  //   mix → audio-panel mic stopped, filter ['rig', 'strudel', 'sequencer',
  //          'vocoder', 'looper', 'freeze', 'modem', 'file', 'app', 'video']
  //          — the rig (signal + looper + freeze stack) is mixed in like
  //          the engines (drives the visualizers AND the recording). The rig
  //          owns its own capture, so 'rig' appears only when the rig is engaged.
  //   all → audio-panel mic running, filter adds 'mic' on top of mix (both)
  // The 'vocoder' source only actually exists when the vocoder panel's feed
  // toggle is on (page-init adopts it then); listing it here just means it's
  // allowed through whenever it is present — opt-in, like the engines.
  // The `onChange` callback only handles visual side-effects from external
  // source changes (e.g. strudel adopt/release while panel is open) so the
  // panel visibility and label stay in sync with whatever's actually live.
  async function startMic(deviceId) {
    // Caller decides how to surface failure. audio.start() already retries
    // without the deviceId constraint when the stored mic is gone, so a
    // throw here means a real problem (denied permission, no input device,
    // etc.) — not just a stale stored deviceId.
    const id = await audio.start(deviceId);
    if (id) storeDeviceId('mic', id);
    micPicker.populate(id);
    return id;
  }
  async function stopMic() {
    await audio.stop();
  }

  function applyAudioFilter() {
    switch (audioMode) {
      case 'off': audio.setSourceFilter([]);                                                            break;
      case 'mic': audio.setSourceFilter(['mic']);                                                       break;
      case 'mix': audio.setSourceFilter(['rig', 'strudel', 'sequencer', 'vocoder', 'looper', 'freeze', 'modem', 'file', 'app', 'video']);         break;
      case 'all': audio.setSourceFilter(['mic', 'rig', 'strudel', 'sequencer', 'vocoder', 'looper', 'freeze', 'modem', 'file', 'app', 'video']);  break;
    }
  }

  function refreshAudioBtn() {
    btnAudio.classList.remove('active', 'active-audio');
    btnAudio.textContent = `audio ${audioMode}`;
    if (audioMode !== 'off') {
      // Pink (active-audio) when the audio-panel mic is open (mic / all); cyan
      // for the produced mix (rig + engines, no casual mic).
      const micEngaged = audioMode === 'mic' || audioMode === 'all';
      btnAudio.classList.add(micEngaged ? 'active-audio' : 'active');
    }
    btnAudio.title = 'Audio source (A) — off / mic (audio-panel mic) / mix (rig + engines) / all (both)';
    // Audio panel visibility tracks "is anything driving reactivity" — open
    // when mode != off.
    audioCard.style.display = audioMode === 'off' ? 'none' : '';
  }

  async function setAudioMode(mode) {
    if (!AUDIO_MODES.includes(mode)) return;
    const prevMode = audioMode;
    audioMode = mode;
    // The audio-panel mic is its own casual input ('mic'), separate from the
    // rig signal ('rig', captured + monitored by the rig). Only 'mic' and 'all'
    // run the audio-panel mic; 'mix' uses the rig signal instead (the rig owns
    // its own capture, so page-init just allows 'rig' through the filter).
    const wantMic = mode === 'mic' || mode === 'all';
    try {
      if (wantMic && !audio.hasSource('mic')) {
        await startMic(getStoredDeviceId('mic'));
      } else if (!wantMic && audio.hasSource('mic')) {
        await stopMic();
      }
    } catch (err) {
      // Mic open failed — roll the displayed mode back so the UI matches
      // reality. The caller (boot, button click handler) decides whether
      // to surface this to the user; we just log and re-throw.
      audioMode = prevMode;
      applyAudioFilter();
      refreshAudioBtn();
      settings.save();
      console.warn('[qualia] setAudioMode failed:', err);
      throw err;
    }
    applyAudioFilter();
    refreshAudioBtn();
    settings.save();
  }

  // External source changes (e.g., strudel adopt/release) only need to
  // refresh the panel visibility; the mode itself is user-driven.
  audio.onChange(() => {
    refreshAudioBtn();
    settings.save();
  });

  btnAudio.addEventListener('click', () => {
    setAudioMode(nextAudioMode()).catch(err => {
      // User explicitly clicked the audio button — surface failures
      // (mic permission denied, no input device) so they know why
      // nothing happened. Auto-boot path silences this via its own catch.
      // A pill, not alert(): this is one pad press away (hotkey A), and a
      // modal dialog freezes the stage until someone walks to the laptop.
      console.warn('[qualia] microphone failed:', err);
      showRecToastError(`Could not open microphone: ${err?.message || err}`);
    });
  });
  function nextAudioMode() {
    const i = AUDIO_MODES.indexOf(audioMode);
    return AUDIO_MODES[(i + 1) % AUDIO_MODES.length];
  }
  // Initial filter + paint. Mic source is opened separately during boot
  // (so the start/silent overlay buttons can sequence permissions).
  applyAudioFilter();
  refreshAudioBtn();

  // ── Mic / cam pickers ─────────────────────────────────────────────────────
  // Forward holder for the vocoder — created later, but the mic picker's
  // onChoose needs to restart its capture when the user swaps devices.
  let _vocoderRef = null;
  const micPicker = wirePicker({
    select: micSelect,
    kind: 'audioinput',
    getCurrentId: () => audio.getCurrentMicId(),
    onChoose: async (id) => {
      // Mic and Strudel coexist on separate analysers — switching mics
      // only restarts the mic source, leaving any active Strudel tap
      // (and its AudioContext) intact.
      if (audio.hasSource('mic')) await audio.stop();
      const chosen = await audio.start(id);
      // Vocoder owns its own getUserMedia stream; propagate the swap so it
      // follows the topbar selection rather than holding onto the previous
      // device. Awaited so a failure here surfaces through the picker's
      // alert path the same way an audio.start failure would.
      try { await _vocoderRef?.setDevice?.(chosen); } catch {}
      return chosen;
    },
    onError: (err) => {
      console.warn('[qualia] mic switch failed:', err);
      showRecToastError(`Could not switch microphone: ${err?.message || err}`);
    },
  });
  const camPicker = wirePicker({
    select: camSelect,
    kind: 'videoinput',
    getCurrentId: () => null,
    onChoose: async (id) => {
      const label = camSelect?.selectedOptions?.[0]?.textContent || '';
      echo.log(`qualia.cam.device(${fmtVal(label || id)})`);
      pose.stopCamera();
      const chosen = await pose.startCamera({ deviceId: id, video: videoEl });
      activateCameraTransform(chosen);
      return chosen;
    },
    // cam-next is a pad key and lands here: a pill, never a blocking alert().
    onError: (err) => {
      console.warn('[qualia] camera switch failed:', err);
      showRecToastError(`Could not switch camera: ${err?.message || err}`);
    },
  });

  // ── Camera card (zoom + flip) ────────────────────────────────────────────
  // Visibility tracks "is the pose camera open" — same as the pose card,
  // but split out so zoom controls live with their visual subject.
  function syncCameraCardVisibility() {
    if (!cameraCard) return;
    const on = poseSelect.value !== 'off';
    cameraCard.style.display = on ? '' : 'none';
    if (on) refreshCameraCard();
  }
  function refreshCameraCard() {
    if (!cameraCard) return;
    const facing = pose.getFacingMode();
    if (camFacingVal) camFacingVal.textContent = facing === 'environment' ? 'rear' : 'front';
    // Zoom row visibility hinges on the active track's capabilities. Most
    // Android phones expose hardware zoom; iOS Safari + many USB webcams
    // do not. We hide the slider entirely (rather than showing it disabled)
    // so the panel stays calm on devices that can't deliver.
    const caps = pose.getZoomCaps();
    if (camZoomRow && camZoomInput) {
      if (caps && caps.max > caps.min) {
        camZoomRow.style.display = '';
        if (camZoomNoneRow) camZoomNoneRow.style.display = 'none';
        camZoomInput.min  = String(caps.min);
        camZoomInput.max  = String(caps.max);
        camZoomInput.step = String(caps.step);
        // Clamp the persisted value to the new caps; reapply on the track.
        const clamped = Math.max(caps.min, Math.min(caps.max, lastZoomValue));
        camZoomInput.value = String(clamped);
        if (camZoomVal) camZoomVal.textContent = `${clamped.toFixed(1)}×`;
        if (clamped !== caps.value) pose.setZoom(clamped);
      } else {
        camZoomRow.style.display = 'none';
        if (camZoomNoneRow) camZoomNoneRow.style.display = '';
      }
    }
    buildCamHwRows();
  }
  // Slider → track zoom. We update the value label optimistically; the
  // track's own clamping is enforced by setZoom.
  camZoomInput?.addEventListener('input', async () => {
    const v = parseFloat(camZoomInput.value);
    lastZoomValue = v;
    if (camZoomVal) camZoomVal.textContent = `${v.toFixed(1)}×`;
    echo.log(`qualia.cam.zoom(${fmtVal(v)})`);
    await pose.setZoom(v);
    settings.save();
  });

  // ── Low-light boost controls (software — works on any camera) ────────────
  // One mode, three choices: off / manual (fixed linear gain, slider) / auto
  // (metered tone map). The engine stores {amount, auto}; auto wins over the
  // amount, so the UI treats them as alternatives — picking manual turns auto
  // off, picking auto parks the amount at 0, and only the chosen mode's row
  // shows. The manual level is remembered while you try the other modes.
  const camLLRow   = document.querySelector('[data-qp="cam-lowlight"]');
  const camLLInput = camLLRow?.querySelector('input[type=range]');
  const camLLVal   = camLLRow?.querySelector('.qp-val');
  const camLLAutoRow = document.querySelector('[data-qp="cam-lowlight-auto"]');
  const camLLModeBtns = [...document.querySelectorAll('[data-ll-mode]')];
  // Pose-card mirror of auto ("night boost") — same engine state.
  const poseNightBtn = document.getElementById('btn-pose-night');
  const LL_MANUAL_DEFAULT = 0.4;   // 1.6×
  let llLastManual = pose.getLowLight().amount > 0 ? pose.getLowLight().amount : LL_MANUAL_DEFAULT;
  const llMode = (ll = pose.getLowLight()) => ll.auto ? 'auto' : (ll.amount > 0 ? 'manual' : 'off');
  const llGainOf = (amount) => 1 + amount * 1.5;   // the worker's manual mapping
  function paintLowLight() {
    const ll = pose.getLowLight();
    const mode = llMode(ll);
    if (ll.amount > 0) llLastManual = ll.amount;
    for (const btn of camLLModeBtns) btn.classList.toggle('active', btn.dataset.llMode === mode);
    if (camLLRow) camLLRow.style.display = mode === 'manual' ? '' : 'none';
    if (camLLAutoRow) camLLAutoRow.style.display = mode === 'auto' ? '' : 'none';
    if (camLLInput) camLLInput.value = String(llLastManual);
    if (camLLVal) camLLVal.textContent = `${llGainOf(llLastManual).toFixed(1)}×`;
    if (poseNightBtn) {
      poseNightBtn.classList.toggle('active', ll.auto);
      poseNightBtn.textContent = ll.auto ? 'on' : 'off';
    }
  }
  function setLowLightMode(mode) {
    if (mode === 'auto')        pose.setLowLight({ auto: true, amount: 0 });
    else if (mode === 'manual') pose.setLowLight({ auto: false, amount: llLastManual });
    else                        pose.setLowLight({ auto: false, amount: 0 });
    const ll = pose.getLowLight();
    echo.log(`qualia.pose.lowLight({ auto: ${ll.auto}, amount: ${fmtVal(ll.amount)} })`);
    paintLowLight();
    settings.save();
  }
  camLLInput?.addEventListener('input', () => {
    llLastManual = parseFloat(camLLInput.value);
    pose.setLowLight({ auto: false, amount: llLastManual });
    echo.log(`qualia.pose.lowLight({ amount: ${fmtVal(pose.getLowLight().amount)} })`, 'pose.lowLight:amount');
    paintLowLight();
    settings.save();
  });
  for (const btn of camLLModeBtns) btn.addEventListener('click', () => setLowLightMode(btn.dataset.llMode));
  // Night boost (pose card) is the auto switch: on = auto, off = no boost.
  poseNightBtn?.addEventListener('click', () => setLowLightMode(pose.getLowLight().auto ? 'off' : 'auto'));
  paintLowLight();

  // ── Detect zoom (pose card) — detector-only centre crop for a far stage ──
  const detZoomRow   = document.querySelector('[data-qp="pose-detect-zoom"]');
  const detZoomInput = detZoomRow?.querySelector('input[type=range]');
  const detZoomVal   = detZoomRow?.querySelector('.qp-val');
  function paintDetectZoom() {
    const z = pose.getDetectZoom();
    if (detZoomInput) detZoomInput.value = String(z);
    if (detZoomVal) detZoomVal.textContent = z > 1 ? `${z.toFixed(1)}×` : 'off';
  }
  detZoomInput?.addEventListener('input', () => {
    pose.setDetectZoom(parseFloat(detZoomInput.value));
    echo.log(`qualia.pose.detectZoom(${fmtVal(pose.getDetectZoom())})`, 'pose.detectZoom');
    paintDetectZoom();
    settings.save();
  });
  paintDetectZoom();

  // ── Hardware camera rows (exposure / shutter / iso / torch …) ────────────
  // Built from the active track's reported capabilities on every card
  // refresh; a camera that exposes nothing gets no rows at all (iOS Safari
  // reports none of these — the card stays calm). Values persist (except
  // torch) and re-apply on the next open/flip, so a dark venue's exposure
  // setup survives a reload.
  const camHwRoot = document.getElementById('cam-hw-rows');
  const CAM_HW_LABELS = {
    exposureMode: 'exposure', exposureCompensation: 'exp comp',
    exposureTime: 'shutter', iso: 'iso', brightness: 'brightness',
    contrast: 'contrast', colorTemperature: 'color temp', torch: 'torch',
  };
  const CAM_HW_TITLES = {
    exposureMode: 'continuous = the camera decides; manual unlocks shutter/iso below. On dark stages try exp comp first (continuous), or shutter + iso (manual).',
    exposureCompensation: 'Exposure bias (EV) in continuous mode — the single biggest dark-stage lever when the camera supports it.',
    exposureTime: 'Shutter time. Longer = brighter but more motion blur. Dragging it switches exposure to manual.',
    iso: 'Sensor gain. Higher = brighter and noisier. Dragging it switches exposure to manual.',
    torch: 'Camera lamp (phones). Deliberately not persisted across reloads.',
  };
  function camHwValText(name, v) {
    if (name === 'exposureTime') return `${(v / 10).toFixed(1)}ms`;   // spec unit: 100 µs
    if (name === 'colorTemperature') return `${Math.round(v)}K`;
    if (name === 'exposureCompensation') return `${v > 0 ? '+' : ''}${(+v).toFixed(1)}`;
    return String(Math.round(v * 100) / 100);
  }
  async function applyCamHw(name, value, { fromRestore = false } = {}) {
    // Numeric exposure controls only bite in the matching exposureMode —
    // nudge the mode over first so the slider does what it looks like it
    // does instead of silently doing nothing.
    const caps = pose.getCamCaps() || {};
    const modes = caps.exposureMode?.options || [];
    if ((name === 'exposureTime' || name === 'iso') && modes.includes('manual')
        && caps.exposureMode?.value !== 'manual') {
      await pose.setCamConstraint('exposureMode', 'manual');
      lastCamAdjust.exposureMode = 'manual';
    }
    if (name === 'exposureCompensation' && modes.includes('continuous')
        && caps.exposureMode?.value === 'manual') {
      await pose.setCamConstraint('exposureMode', 'continuous');
      lastCamAdjust.exposureMode = 'continuous';
    }
    const ok = await pose.setCamConstraint(name, value);
    if (ok && name !== 'torch') lastCamAdjust[name] = value;
    if (!fromRestore) settings.save();
    return ok;
  }
  function buildCamHwRows() {
    if (!camHwRoot) return;
    camHwRoot.textContent = '';
    const caps = pose.getCamCaps();
    if (!caps) return;
    for (const [name, cap] of Object.entries(caps)) {
      const row = document.createElement('div');
      row.className = 'qp-row';
      if (CAM_HW_TITLES[name]) row.title = CAM_HW_TITLES[name];
      const label = document.createElement('label');
      label.textContent = CAM_HW_LABELS[name] || name;
      const val = document.createElement('span');
      val.className = 'qp-val';
      label.appendChild(val);
      row.appendChild(label);
      if (cap.options) {
        const sel = document.createElement('select');
        sel.className = 'qp-select';
        for (const o of cap.options) {
          const opt = document.createElement('option');
          opt.value = o; opt.textContent = o;
          sel.appendChild(opt);
        }
        sel.value = cap.value;
        sel.addEventListener('change', () => {
          echo.log(`qualia.cam.adjust({ ${name}: ${fmtVal(sel.value)} })`, `cam.adjust:${name}`);
          applyCamHw(name, sel.value);
        });
        row.appendChild(sel);
      } else if (cap.toggle) {
        const btn = document.createElement('button');
        btn.className = 'qp-toggle';
        const paintBtn = (on) => {
          btn.classList.toggle('active', on);
          btn.textContent = on ? 'on' : 'off';
        };
        paintBtn(!!cap.value);
        btn.addEventListener('click', async () => {
          const on = !btn.classList.contains('active');
          echo.log(`qualia.cam.adjust({ ${name}: ${on} })`, `cam.adjust:${name}`);
          if (await applyCamHw(name, on)) paintBtn(on);
        });
        row.appendChild(btn);
      } else {
        const input = document.createElement('input');
        input.type = 'range';
        input.min = String(cap.min);
        input.max = String(cap.max);
        input.step = String(cap.step);
        input.value = String(cap.value);
        // Exposure compensation has a true neutral (0 EV) — let the global
        // double-click-to-reset handler land there. The other hardware
        // sliders have no meaningful numeric default (their "default" is
        // continuous auto mode — the card's reset button), so they carry
        // none and the delegated handler skips them.
        if (name === 'exposureCompensation' && cap.min <= 0 && cap.max >= 0) {
          input.dataset.reset = '0';
        }
        val.textContent = camHwValText(name, cap.value);
        input.addEventListener('input', () => {
          const v = parseFloat(input.value);
          val.textContent = camHwValText(name, v);
          echo.log(`qualia.cam.adjust({ ${name}: ${fmtVal(v)} })`, `cam.adjust:${name}`);
          applyCamHw(name, v);
        });
        row.appendChild(input);
      }
      camHwRoot.appendChild(row);
    }
  }
  // Re-apply persisted hardware adjustments to a freshly-opened track (new
  // capabilities each open/flip; values clamped to them). exposureMode goes
  // first so dependent numeric values land in the mode they need. Direct
  // constraint calls — no applyCamHw — so a restore never saves settings or
  // re-derives modes.
  async function restoreCamAdjust() {
    const caps = pose.getCamCaps();
    if (!caps) return;
    const entries = Object.entries(lastCamAdjust)
      .sort(([a]) => (a === 'exposureMode' ? -1 : 1));
    for (const [name, v] of entries) {
      const cap = caps[name];
      if (!cap) continue;
      let value = v;
      if (cap.options) {
        if (!cap.options.includes(v)) continue;
      } else if (typeof cap.min === 'number') {
        value = Math.max(cap.min, Math.min(cap.max, +v));
      }
      await pose.setCamConstraint(name, value);
    }
  }

  // ── Camera light defaults reset — software boost off, hardware back to
  // the camera's own automatics, under-opacity 100%. Deliberately narrow: zoom, facing, rotation
  // and mirror are framing choices with their own reset paths (double-click
  // / per-device restore), not part of the light pipeline.
  async function resetCamDefaults() {
    pose.setLowLight({ amount: 0, auto: false });
    llLastManual = LL_MANUAL_DEFAULT;
    paintLowLight();
    for (const k of Object.keys(lastCamAdjust)) delete lastCamAdjust[k];
    const caps = pose.getCamCaps();
    if (caps?.exposureMode?.options?.includes('continuous')) {
      await pose.setCamConstraint('exposureMode', 'continuous');
    }
    if (caps?.torch) await pose.setCamConstraint('torch', false);
    buildCamHwRows();
    // How the camera is laid over the quale in size 'under' — a look, not
    // framing, so it goes back to 100% with the rest.
    setCamUnderOpacity(1, false);
    settings.save();
  }
  document.getElementById('btn-cam-defaults')?.addEventListener('click', () => {
    echo.log('qualia.cam.reset()');
    resetCamDefaults();
  });
  // Snap mirror to the active lens: front (selfie / 'user') cameras read most
  // naturally mirrored — you move left, the preview moves left — while a rear
  // ('environment') camera must NOT be mirrored or any text/scene comes out
  // backwards. So every facing change re-derives mirror from the lens. The M
  // key / mirror button still let the performer override for the current lens
  // afterwards; the override just lasts until the next flip.
  function applyMirrorForFacing() {
    const front = pose.getFacingMode() !== 'environment';
    if (getMirror() !== front) setMirror(front);
    btnCamMirror.classList.toggle('active', getMirror());
  }
  // A camera just became live: restore its remembered rotation/mirror (per
  // deviceId — a sideways-clamped USB cam stays sideways, the FaceTime cam
  // keeps its selfie mirror) and sync the buttons + split box to whatever
  // transform is now in effect. A camera seen for the first time keeps the
  // current transform, except that a facing flip still derives mirror from
  // the lens (front → mirrored, rear → not).
  function activateCameraTransform(deviceId, { deriveMirrorIfNew = false } = {}) {
    const restored = setActiveCamera(deviceId);
    if (!restored && deriveMirrorIfNew) applyMirrorForFacing();
    btnCamRotate.textContent = `rot ${getRotation()}°`;
    btnCamRotate.classList.toggle('active', getRotation() !== 0);
    btnCamMirror.classList.toggle('active', getMirror());
    syncSplitCameraBox();
  }
  // Flip front/back. Drops the persisted deviceId on purpose — the OS
  // picks whichever lens matches the requested side.
  async function flipCameraFacing() {
    if (poseSelect.value !== 'camera') return;
    echo.log('qualia.cam.flip()');
    try {
      const id = await pose.flipFacing();
      if (id) storeDeviceId('cam', id);
      camPicker.populate(id);
      refreshCameraCard();
      // Restore this lens's remembered transform; a first-seen lens derives
      // mirror from facing (front → on, rear → off).
      activateCameraTransform(id, { deriveMirrorIfNew: true });
      // Reapply persisted zoom to the new track (it has its own capabilities).
      // refreshCameraCard already clamps + re-applies; nothing else needed.
      // Hardware exposure/iso/… follow the same pattern, plus a late refresh
      // for capabilities that populate a beat after the track opens.
      restoreCamAdjust();
      setTimeout(refreshCameraCard, 1200);
      settings.save();
    } catch (err) {
      console.warn('[qualia] camera flip failed:', err);
      showRecToastError(`Could not flip camera: ${err.message || err}`);
    }
  }
  camFlipBtn?.addEventListener('click', flipCameraFacing);
  if (typeof stored.cameraZoom === 'number') lastZoomValue = stored.cameraZoom;
  if (cameraCard && typeof stored.cameraCollapsed === 'boolean') {
    cameraCard.classList.toggle('collapsed', stored.cameraCollapsed);
  }

  // ── Pose source ───────────────────────────────────────────────────────────
  // The cam-action buttons (size / rotate / mirror) are now always visible
  // in the camera popover — they're pure toggles that work whether the
  // camera is on or off, and keeping them visible avoids the "empty
  // popover" bug seen on Android when startCamera hiccups silently. Only
  // pose-max + cam-select remain gated on camera state.
  poseSelect.addEventListener('change', async () => {
    const v = poseSelect.value;
    echo.log(`qualia.cam.source('${v}')`);
    if (v === 'off') {
      // Dual camera stays "wanted" so the next camera-on restores it.
      if (dualCam.isActive()) await dualCam.disable({ reopen: false, keepWanted: true });
      pose.stopCamera();
      videoEl.classList.remove('visible');
      camSelect.style.display = 'none';
      posesSelect.style.display = 'none';
    } else if (v === 'camera') {
      try {
        const id = await pose.startCamera({ deviceId: getStoredDeviceId('cam'), video: videoEl });
        if (id) storeDeviceId('cam', id);
        activateCameraTransform(id);
        posesSelect.style.display = '';
        camPicker.populate(id);
        // Hardware exposure/iso/… restore. Capabilities sometimes populate a
        // beat after the track opens — refresh the card again once they're
        // in so the rows appear without a flip/reopen.
        restoreCamAdjust();
        setTimeout(refreshCameraCard, 1200);
        // Dual camera was on last time — bring camera 2 back (quietly: a
        // missing 2nd camera just leaves the single camera running).
        if (dualCam.isWanted() || dualCamPending) {
          const quiet = !dualCamPending;
          dualCamPending = false;
          enableDualCam({ quiet });
        }
      } catch (err) {
        // Surface to console too — alerts on Android sometimes get
        // dismissed by the OS before the user reads them; the console
        // copy survives so a remote debugger can confirm.
        console.error('[qualia] camera startup failed:', err);
        // Non-blocking (see the mic handler): the pose toggle and cam-next are
        // pad keys, and a camera that was unplugged must not stop the show.
        showRecToastError(`Could not open camera: ${err.message || err}`);
        poseSelect.value = 'off';
      }
    }
    syncPoseCardVisibility();
    syncCameraCardVisibility();
    refreshGroupActiveDots();
    settings.save();
  });

  // Camera reclaimed by the OS/another app and pose.js's keep-alive gave up
  // (see recoverCamera) — pose.stopCamera() already ran, so just sync the
  // controls so they don't keep claiming the camera is on.
  window.addEventListener('qualia:camera-lost', () => {
    if (poseSelect.value === 'off') return;
    poseSelect.value = 'off';
    camSelect.style.display = 'none';
    posesSelect.style.display = 'none';
    syncPoseCardVisibility();
    syncCameraCardVisibility();
    refreshGroupActiveDots();
    settings.save();
  });

  // ── Dual camera (duo sets) ────────────────────────────────────────────────
  // Two cameras composited into the one camera frame; pose on each raw feed,
  // camera 2's people appended after camera 1's (see dual-cam.js). The toggle
  // lives in the camera card; any other camera action (source off, flip,
  // picker) drops back to one camera through pose.stopCamera().
  const camDualBtn    = document.getElementById('btn-cam-dual');
  const camDualVal    = document.getElementById('cam-dual-val');
  const camDualNote   = document.getElementById('cam-dual-note');
  const camDualRows   = document.getElementById('cam-dual-rows');
  const camDualCam2   = document.getElementById('cam-dual-cam2');
  const camDualLayout = document.getElementById('cam-dual-layout');
  const camDualSwap   = document.getElementById('btn-cam-dual-swap');
  const camDualPose   = document.getElementById('btn-cam-dual-pose');
  const camDualPipRow = document.getElementById('cam-dual-pip-row');
  const camDualPip    = document.getElementById('cam-dual-pip-corner');
  const camDualRot1   = document.getElementById('btn-cam-dual-rot1');
  const camDualRot2   = document.getElementById('btn-cam-dual-rot2');
  const camDualSplitRow  = document.getElementById('cam-dual-split-row');
  const camDualSplit     = document.getElementById('cam-dual-split');
  const camDualSplitVal  = document.getElementById('cam-dual-split-val');
  const camDualPipSizeRow = document.getElementById('cam-dual-pip-size-row');
  const camDualPipSize   = document.getElementById('cam-dual-pip-size');
  const camDualPipSizeVal = document.getElementById('cam-dual-pip-size-val');
  const camDualBlendRows = document.getElementById('cam-dual-blend-rows');
  const camDualBlendMode = document.getElementById('cam-dual-blend-mode');
  const camDualBlendMix  = document.getElementById('cam-dual-blend-mix');
  const camDualBlendMixVal = document.getElementById('cam-dual-blend-mix-val');
  const camDualFrameBtns = [document.getElementById('btn-cam-dual-frame-1'), document.getElementById('btn-cam-dual-frame-2')];
  const camDualFrameReset = document.getElementById('btn-cam-dual-frame-reset');
  const camDualFrameZoom = document.getElementById('cam-dual-frame-zoom');
  const camDualFrameX    = document.getElementById('cam-dual-frame-x');
  const camDualFrameY    = document.getElementById('cam-dual-frame-y');
  const camDualFrameZoomVal = document.getElementById('cam-dual-frame-zoom-val');
  const camDualFrameXVal = document.getElementById('cam-dual-frame-x-val');
  const camDualFrameYVal = document.getElementById('cam-dual-frame-y-val');
  let camDualFrameIdx = 0;   // which camera the frame sliders edit (0 = cam 1)
  const dualCam = createDualCam({ pose, videoEl, onChange: paintDualCam });
  let dualCamCount = 0;   // videoinputs seen at the last probe
  let dualCamPending = false;
  function setDualNote(text) {
    if (!camDualNote) return;
    camDualNote.style.display = text ? '' : 'none';
    const l = camDualNote.querySelector('label');
    if (l) l.textContent = text || '';
  }
  function paintDualCam(st = dualCam.getState()) {
    if (!camDualBtn) return;
    camDualBtn.classList.toggle('active', st.active);
    camDualBtn.textContent = st.busy ? '…' : (st.active ? 'on' : 'off');
    camDualBtn.disabled = st.busy || (!st.active && dualCamCount > 0 && dualCamCount < 2);
    if (camDualVal) camDualVal.textContent = st.active ? (DUAL_LAYOUT_LABELS[st.layout] || st.layout) : '';
    if (camDualRows) camDualRows.style.display = st.active ? '' : 'none';
    if (camDualLayout) camDualLayout.value = st.layout;
    if (camDualSwap) { camDualSwap.classList.toggle('active', st.swap); camDualSwap.textContent = st.swap ? 'on' : 'off'; }
    if (camDualPose) { camDualPose.classList.toggle('active', st.pose2); camDualPose.textContent = st.pose2 ? 'on' : 'off'; }
    if (camDualPipRow) camDualPipRow.style.display = st.layout === 'pip' ? '' : 'none';
    if (camDualPip) camDualPip.value = st.pipCorner;
    if (camDualRot1) { camDualRot1.textContent = `cam 1 ${st.rot1}°`; camDualRot1.classList.toggle('active', st.rot1 !== 0); }
    if (camDualRot2) { camDualRot2.textContent = `cam 2 ${st.rot2}°`; camDualRot2.classList.toggle('active', st.rot2 !== 0); }
    // Finer control: only the rows the layout uses are shown.
    const split = st.layout === 'side' || st.layout === 'stack', blend = st.layout === 'blend';
    if (camDualSplitRow) camDualSplitRow.style.display = split ? '' : 'none';
    if (camDualSplit) camDualSplit.value = String(Math.round(st.split * 100));
    if (camDualSplitVal) camDualSplitVal.textContent = `${Math.round(st.split * 100)}%`;
    if (camDualPipSizeRow) camDualPipSizeRow.style.display = st.layout === 'pip' ? '' : 'none';
    if (camDualPipSize) camDualPipSize.value = String(Math.round(st.pipSize * 100));
    if (camDualPipSizeVal) camDualPipSizeVal.textContent = `${Math.round(st.pipSize * 100)}%`;
    if (camDualBlendRows) camDualBlendRows.style.display = blend ? '' : 'none';
    if (camDualBlendMode) camDualBlendMode.value = st.blendMode;
    if (camDualBlendMix) camDualBlendMix.value = String(Math.round(st.blendMix * 100));
    if (camDualBlendMixVal) camDualBlendMixVal.textContent = `${Math.round(st.blendMix * 100)}%`;
    const fr = camDualFrameIdx === 0 ? st.frame1 : st.frame2;
    // Blend's fixed floor, or (side / stack / pip) where this feed just fits whole.
    const zMin = st.zoomMin?.[camDualFrameIdx] ?? (blend ? DUAL_ZOOM_MIN_BLEND : 1);
    const zoom = Math.max(zMin, fr.zoom);
    camDualFrameBtns.forEach((b, i) => {
      if (!b) return;
      const f = i === 0 ? st.frame1 : st.frame2;
      b.classList.toggle('active', i === camDualFrameIdx);
      b.textContent = `cam ${i + 1}${(f.x || f.y || f.zoom !== 1) ? ' •' : ''}`;   // • = framed (not centred)
    });
    if (camDualFrameZoom) { camDualFrameZoom.min = String(zMin); camDualFrameZoom.value = String(zoom); }
    if (camDualFrameZoomVal) camDualFrameZoomVal.textContent = `${zoom.toFixed(2)}×`;
    if (camDualFrameX) camDualFrameX.value = String(fr.x);
    if (camDualFrameXVal) camDualFrameXVal.textContent = fr.x ? fr.x.toFixed(2) : '0';
    if (camDualFrameY) camDualFrameY.value = String(fr.y);
    if (camDualFrameYVal) camDualFrameYVal.textContent = fr.y ? fr.y.toFixed(2) : '0';
    if (st.error) setDualNote(st.error);
    else if (!st.active && dualCamCount > 0 && dualCamCount < 2) setDualNote('needs a second camera (USB webcam / Continuity Camera)');
    else setDualNote('');
  }
  async function refreshDualCam() {
    const { cameras, list } = await dualCam.probe();
    dualCamCount = cameras;
    if (camDualCam2) {
      const { a, b } = dualCam.getDeviceIds();
      camDualCam2.innerHTML = '';
      list.forEach((d, i) => {
        if (d.deviceId === a) return;
        const o = document.createElement('option');
        o.value = d.deviceId;
        o.textContent = d.label || `Camera ${i + 1}`;
        camDualCam2.appendChild(o);
      });
      if (b) camDualCam2.value = b;
    }
    paintDualCam();
  }
  async function enableDualCam({ deviceB, quiet = false } = {}) {
    if (poseSelect.value !== 'camera') {
      // Dual needs the camera on; open camera 1 first (normal path).
      dualCamPending = true;   // the change handler re-enters here once camera 1 is open
      poseSelect.value = 'camera';
      poseSelect.dispatchEvent(new Event('change'));
      return;
    }
    echo.log(`qualia.cam.dual(true)`);
    try {
      await dualCam.enable({ deviceB });
      activateCameraTransform('dual');
      refreshCameraCard();
      settings.save();
    } catch (err) {
      if (!quiet) console.warn('[qualia] dual camera unavailable:', err?.message || err);
      activateCameraTransform(pose.getActiveDeviceId?.() || null);
    }
    await refreshDualCam();
  }
  async function disableDualCam() {
    echo.log(`qualia.cam.dual(false)`);
    await dualCam.disable();
    activateCameraTransform(pose.getActiveDeviceId?.() || null);
    refreshCameraCard();
    await refreshDualCam();
  }
  camDualBtn?.addEventListener('click', () => {
    if (dualCam.isActive()) disableDualCam();
    else enableDualCam();
  });
  camDualCam2?.addEventListener('change', () => {
    if (dualCam.isActive() && camDualCam2.value) enableDualCam({ deviceB: camDualCam2.value });
  });
  camDualLayout?.addEventListener('change', () => {
    dualCam.setLayout(camDualLayout.value);
    echo.log(`qualia.cam.dualLayout('${camDualLayout.value}')`);
  });
  camDualPip?.addEventListener('change', () => {
    const c = dualCam.setPipCorner(camDualPip.value);
    echo.log(`qualia.cam.dualPip('${c}')`);
  });
  camDualRot1?.addEventListener('click', () => echo.log(`qualia.cam.dualRotate(1, ${dualCam.cycleRotation(0)})`));
  camDualRot2?.addEventListener('click', () => echo.log(`qualia.cam.dualRotate(2, ${dualCam.cycleRotation(1)})`));
  camDualSwap?.addEventListener('click', () => {
    const on = dualCam.setSwap(!dualCam.getState().swap);
    echo.log(`qualia.cam.dualSwap(${on})`);
  });
  camDualPose?.addEventListener('click', () => {
    const on = dualCam.setPose2(!dualCam.getState().pose2);
    echo.log(`qualia.cam.dualPose(${on})`);
  });
  // Finer control. Sliders echo under a key so a drag is one line in the log.
  camDualSplit?.addEventListener('input', () => {
    const v = dualCam.setSplit(parseFloat(camDualSplit.value) / 100);
    echo.log(`qualia.cam.dualSplit(${fmtVal(v)})`, 'cam.dualSplit');
  });
  camDualSplit?.addEventListener('dblclick', () => {
    echo.log(`qualia.cam.dualSplit(${fmtVal(dualCam.setSplit(0.5))})`, 'cam.dualSplit');
  });
  camDualPipSize?.addEventListener('input', () => {
    const v = dualCam.setPipSize(parseFloat(camDualPipSize.value) / 100);
    echo.log(`qualia.cam.dualPipSize(${fmtVal(v)})`, 'cam.dualPipSize');
  });
  camDualBlendMode?.addEventListener('change', () => {
    echo.log(`qualia.cam.dualBlend('${dualCam.setBlendMode(camDualBlendMode.value)}')`);
  });
  camDualBlendMix?.addEventListener('input', () => {
    const v = dualCam.setBlendMix(parseFloat(camDualBlendMix.value) / 100);
    echo.log(`qualia.cam.dualMix(${fmtVal(v)})`, 'cam.dualMix');
  });
  camDualFrameBtns.forEach((b, i) => b?.addEventListener('click', () => { camDualFrameIdx = i; paintDualCam(); }));
  const echoDualFrame = (f) => echo.log(
    `qualia.cam.dualFrame(${camDualFrameIdx + 1}, { x: ${fmtVal(f.x)}, y: ${fmtVal(f.y)}, zoom: ${fmtVal(f.zoom)} })`,
    `cam.dualFrame:${camDualFrameIdx + 1}`);
  for (const [input, key] of [[camDualFrameZoom, 'zoom'], [camDualFrameX, 'x'], [camDualFrameY, 'y']]) {
    input?.addEventListener('input', () => echoDualFrame(dualCam.setFrame(camDualFrameIdx, { [key]: parseFloat(input.value) })));
  }
  camDualFrameReset?.addEventListener('click', () => echoDualFrame(dualCam.setFrame(camDualFrameIdx, null)));
  navigator.mediaDevices?.addEventListener?.('devicechange', () => { refreshDualCam(); });
  refreshDualCam();

  // ── Cam size cycle ────────────────────────────────────────────────────────
  // Stored as an index (settings + qualems), so new sizes go on the END of
  // CAM_SIZES; CAM_CYCLE is the order the button / C key steps through.
  //   under — the full-size camera UNDER the quale instead of over it: the
  //   quale canvas already screen-blends, so its dark parts show the camera
  //   at full strength and its light glows on top. The element keeps
  //   size-full (so every full-size rule — no drag offset, fills the stage —
  //   applies) plus size-under; body.cam-under drops it below Hydra and
  //   screen-blends Hydra over it too (qualia.astro). Opacity: camUnderOpacity.
  const CAM_SIZES = ['small', 'large', 'full', 'hidden', 'under'];
  const CAM_CYCLE = [0, 1, 2, 4, 3];
  function setCamSize(idx) {
    camSizeIdx = ((idx % CAM_SIZES.length) + CAM_SIZES.length) % CAM_SIZES.length;
    const s = CAM_SIZES[camSizeIdx];
    const fills = s === 'full' || s === 'under';
    videoEl.classList.remove('hidden','size-large','size-full','size-under');
    if (s === 'hidden') videoEl.classList.add('hidden');
    if (s === 'large')  videoEl.classList.add('size-large');
    if (fills)          videoEl.classList.add('size-full');
    if (s === 'under')  videoEl.classList.add('size-under');
    document.body.classList.toggle('cam-under', s === 'under');
    syncCamUnderRow();
    btnCamera.classList.toggle('active', s !== 'hidden');
    btnCamera.textContent = s === 'full' ? 'cam full'
                         : s === 'under' ? 'cam under'
                         : s === 'large' ? 'cam large'
                         : s === 'small' ? 'camera'
                         : 'cam off';
    // Drag offset is meaningless in size-full (the element fills the
    // viewport and the bottom/right CSS is overridden). For all other
    // sizes, reapply so a previously-dragged placement survives.
    // applyVideoOffset is a hoisted function declaration further down.
    if (fills) {
      videoEl.style.bottom = '';
      videoEl.style.right  = '';
    } else {
      applyVideoOffset();
    }
    settings.save();
  }
  // Camera opacity in "under" (0.1..1, default 1). The camera card's row only
  // shows in that mode; persisted with the settings and saved in qualems.
  const camUnderRow = document.querySelector('[data-qp="cam-under-opacity"]');
  function setCamUnderOpacity(v, save = true) {
    const n = Number(v);
    camUnderOpacity = Math.max(0.1, Math.min(1, Number.isFinite(n) ? n : 1));
    document.documentElement.style.setProperty('--cam-under-opacity', String(camUnderOpacity));
    const input = camUnderRow?.querySelector('input[type=range]');
    const val   = camUnderRow?.querySelector('.qp-val');
    if (input) input.value = String(camUnderOpacity);
    if (val) val.textContent = `${Math.round(camUnderOpacity * 100)}%`;
    if (save) settings.save();
    return camUnderOpacity;
  }
  function syncCamUnderRow() {
    if (camUnderRow) camUnderRow.style.display = CAM_SIZES[camSizeIdx] === 'under' ? '' : 'none';
  }
  camUnderRow?.querySelector('input[type=range]')?.addEventListener('input', (e) => {
    setCamUnderOpacity(e.target.value);
    echo.log(`qualia.cam.underOpacity(${camUnderOpacity})`);
  });
  setCamUnderOpacity(camUnderOpacity, false);
  btnCamera.addEventListener('click', () => {
    const at = CAM_CYCLE.indexOf(camSizeIdx);
    setCamSize(CAM_CYCLE[(at + 1) % CAM_CYCLE.length]);
    echo.log(`qualia.cam.size('${CAM_SIZES[camSizeIdx]}')`);
  });
  setCamSize(camSizeIdx);

  // ── Code-API camera helpers (qualia.cam.list/device/next/size/show) ───────
  // Preview size by name. 'hidden' only fades the <video> (opacity 0) — the
  // track keeps running, so pose detection and the camera quale carry on.
  // show(false)/show(true) remember the last visible size to come back to.
  let lastVisibleCamSizeIdx = CAM_SIZES[camSizeIdx] === 'hidden' ? 0 : camSizeIdx;
  function getCamSizeName() { return CAM_SIZES[camSizeIdx]; }
  function setCamSizeByName(v) {
    const idx = typeof v === 'number' ? v : CAM_SIZES.indexOf(String(v).toLowerCase());
    if (idx < 0 || !Number.isFinite(idx)) {
      console.warn(`[qualia] cam.size: expected ${CAM_SIZES.join(' | ')}, got "${v}"`);
      return;
    }
    const cur = CAM_SIZES[camSizeIdx];
    if (cur !== 'hidden') lastVisibleCamSizeIdx = camSizeIdx;
    setCamSize(idx | 0);
  }
  function setCamShown(on) {
    const hidden = CAM_SIZES[camSizeIdx] === 'hidden';
    if (on && hidden) setCamSize(lastVisibleCamSizeIdx);
    else if (!on && !hidden) setCamSizeByName('hidden');
  }

  async function listCams() {
    const all = await navigator.mediaDevices.enumerateDevices();
    const activeId = pose.getActiveDeviceId?.() || null;
    return all.filter(d => d.kind === 'videoinput').map((d, i) => ({
      index: i,
      id: d.deviceId,
      label: d.label || `Camera ${i + 1}`,
      active: !!activeId && d.deviceId === activeId,
    }));
  }
  // Selections are serialized — a patterned cam.device("<0 1>") lane can fire
  // again before the previous getUserMedia settles, and two overlapping opens
  // fight over the track.
  let camSwitchChain = Promise.resolve();
  function selectCam(ref) {
    const run = async () => {
      const cams = await listCams();
      if (!cams.length) { console.warn('[qualia] cam.device: no cameras found'); return null; }
      let target = null;
      const n = typeof ref === 'number' ? ref
              : (typeof ref === 'string' && /^-?\d+$/.test(ref.trim())) ? +ref : null;
      if (n !== null) {
        target = cams[((n % cams.length) + cams.length) % cams.length];
      } else {
        const s = String(ref ?? '');
        const lower = s.toLowerCase();
        target = cams.find(c => c.id === s)
              || cams.find(c => c.label.toLowerCase() === lower)
              || cams.find(c => c.label.toLowerCase().includes(lower));
      }
      if (!target) { console.warn(`[qualia] cam.device: no camera matches "${ref}"`); return null; }
      if (poseSelect.value === 'off') {
        // Camera is off: remember the choice and open it via the normal
        // pose-source path (which reads the stored id).
        storeDeviceId('cam', target.id);
        poseSelect.value = 'camera';
        poseSelect.dispatchEvent(new Event('change'));
        return { index: target.index, id: target.id, label: target.label };
      }
      if (target.active) return { index: target.index, id: target.id, label: target.label };
      pose.stopCamera();
      const chosen = await pose.startCamera({ deviceId: target.id, video: videoEl });
      activateCameraTransform(chosen);
      if (chosen) storeDeviceId('cam', chosen);
      camPicker.populate(chosen);
      restoreCamAdjust();
      setTimeout(refreshCameraCard, 1200);
      const c = (await listCams()).find(x => x.id === chosen) || target;
      return { index: c.index, id: c.id, label: c.label };
    };
    const p = camSwitchChain.then(run, run);
    camSwitchChain = p.catch((err) => console.warn('[qualia] camera switch failed:', err));
    return p;
  }
  async function stepCam(dir = 1) {
    const cams = await listCams();
    if (!cams.length) return null;
    const cur = cams.findIndex(c => c.active);
    const from = cur < 0 ? (dir > 0 ? -1 : 0) : cur;
    return selectCam(from + (dir < 0 ? -1 : 1));
  }

  // ── Split-screen (camera ⟂ visualizer) ────────────────────────────────────
  // A dedicated control, separate from the floating cam-size cycle: split is a
  // layout mode (the fx stage shrinks to one half, the camera fills the other),
  // not a placement of the floating preview. The fx backing buffer halves
  // automatically once core.refreshSize() re-reads the (now-smaller) canvas
  // box. Both panels are captured in viewport recordings — see
  // recordCompositeUpdate. A draggable splitter with snap-assist sets the ratio.
  const splitterEl  = document.getElementById('cam-splitter');
  const btnCamSplit = document.getElementById('btn-cam-split');

  function applySplit() {
    const on = splitMode !== 'off';
    document.body.classList.toggle('split-v', isVerticalSplit(splitMode));
    document.body.classList.toggle('split-h', isHorizontalSplit(splitMode));
    document.body.classList.toggle('split-swap', isSwappedSplit(splitMode));
    document.body.style.setProperty('--split-ratio', String(splitRatio));
    if (btnCamSplit) {
      btnCamSplit.classList.toggle('active', on);
      btnCamSplit.textContent = splitMode === 'vertical'        ? 'cam right'
                              : splitMode === 'vertical-swap'   ? 'cam left'
                              : splitMode === 'horizontal'      ? 'cam below'
                              : splitMode === 'horizontal-swap' ? 'cam above'
                              : 'split';
    }
    // Leaving split: restore the floating preview's dragged placement. Entering:
    // clear the inline bottom/right so the CSS panel rules take over cleanly.
    if (on) {
      videoEl.style.top = videoEl.style.left = videoEl.style.right = videoEl.style.bottom = '';
    } else {
      applyVideoOffset();
    }
    // Re-sync both layers to the new stage (host-watching ResizeObserver
    // won't fire for a fixed-canvas-only change).
    core.refreshSize();
    overlay.refreshSize();
    syncSplitCameraBox();
  }

  // Camera rotation (90/270) + split: a CSS rotate() is visual-only, so the
  // half-panel-sized #video, once rotated a quarter turn, no longer fills its
  // panel — it becomes a centered landscape strip (the reported bug). For
  // quarter rotations in split mode, transpose the element's box to the
  // panel's swapped dimensions and re-center it so the post-rotation bounding
  // box lands back exactly on the panel. 0/180 rotations and the non-split
  // floating preview are left entirely to CSS (cleared inline overrides).
  function syncSplitCameraBox() {
    const rot = getRotation();
    const quarter = (rot === 90 || rot === 270);
    if (splitMode === 'off' || !quarter) {
      videoEl.style.width = videoEl.style.height = videoEl.style.left = videoEl.style.top = '';
      return;
    }
    const vw = window.innerWidth, vh = window.innerHeight;
    const swapped = isSwappedSplit(splitMode);
    let pL, pT, pW, pH;
    if (isVerticalSplit(splitMode)) {
      pW = vw * (1 - splitRatio); pH = vh;
      pL = swapped ? 0 : vw - pW;  pT = 0;
    } else {
      pW = vw; pH = vh * (1 - splitRatio);
      pL = 0;  pT = swapped ? 0 : vh - pH;
    }
    // Transpose (so a 90/270 spin fills the panel) and centre on the panel.
    videoEl.style.width  = `${pH}px`;
    videoEl.style.height = `${pW}px`;
    videoEl.style.left   = `${pL + (pW - pH) / 2}px`;
    videoEl.style.top    = `${pT + (pH - pW) / 2}px`;
  }

  function setSplitMode(mode) {
    splitMode = SPLIT_MODES.includes(mode) ? mode : 'off';
    applySplit();
    refreshGroupActiveDots();
    settings.save();
  }

  btnCamSplit?.addEventListener('click', () => {
    const i = SPLIT_MODES.indexOf(splitMode);
    setSplitMode(SPLIT_MODES[(i + 1) % SPLIT_MODES.length]);
    echo.log(`qualia.cam.split('${SPLIT_ALIAS_OUT[splitMode] || splitMode}')`);
  });
  // cam.split names: the button's own words (right/left/below/above) plus
  // the internal mode ids.
  function setSplitByName(v) {
    const m = SPLIT_ALIAS_IN[String(v).toLowerCase()] ?? String(v).toLowerCase();
    if (!SPLIT_MODES.includes(m)) {
      console.warn(`[qualia] cam.split: expected off | right | left | below | above, got "${v}"`);
      return;
    }
    setSplitMode(m);
  }

  // Splitter drag — free-drag with snap-assist near 1/3, 1/2, 2/3, clamped so
  // neither panel collapses. Ratio updates the CSS var live; the fx re-size is
  // rAF-throttled so a fast drag doesn't thrash applyDpr.
  const SNAP_POINTS = [1 / 3, 1 / 2, 2 / 3];
  const SNAP_TOL = 0.03;
  let splitDragging = false;
  let splitRafPending = false;
  function ratioFromPointer(clientX, clientY) {
    let r = isVerticalSplit(splitMode)
      ? clientX / Math.max(1, window.innerWidth)
      : clientY / Math.max(1, window.innerHeight);
    // Swapped layouts anchor the fx panel to the far edge, so the pointer's
    // fraction of the axis is the camera's share — invert it to get fx's.
    if (isSwappedSplit(splitMode)) r = 1 - r;
    for (const p of SNAP_POINTS) { if (Math.abs(r - p) < SNAP_TOL) { r = p; break; } }
    return Math.min(SPLIT_MAX, Math.max(SPLIT_MIN, r));
  }
  splitterEl?.addEventListener('pointerdown', (ev) => {
    if (splitMode === 'off') return;
    splitDragging = true;
    document.body.classList.add('split-dragging');
    try { splitterEl.setPointerCapture(ev.pointerId); } catch {}
    ev.preventDefault();
    // Keep the drag from bubbling to the body-level canvas gesture handler,
    // which would otherwise read the splitter drag as a swipe and cycle the
    // active quale on release.
    ev.stopPropagation();
  });
  splitterEl?.addEventListener('pointermove', (ev) => {
    if (!splitDragging) return;
    splitRatio = ratioFromPointer(ev.clientX, ev.clientY);
    document.body.style.setProperty('--split-ratio', String(splitRatio));
    if (!splitRafPending) {
      splitRafPending = true;
      requestAnimationFrame(() => {
        splitRafPending = false;
        core.refreshSize();
        overlay.refreshSize();
        syncSplitCameraBox();
      });
    }
  });
  function endSplitDrag(ev) {
    if (!splitDragging) return;
    splitDragging = false;
    document.body.classList.remove('split-dragging');
    try { splitterEl.releasePointerCapture(ev.pointerId); } catch {}
    core.refreshSize();
    overlay.refreshSize();
    syncSplitCameraBox();
    settings.save();
  }
  splitterEl?.addEventListener('pointerup', endSplitDrag);
  splitterEl?.addEventListener('pointercancel', endSplitDrag);

  // Apply the restored split state once everything's wired.
  applySplit();

  // ── Cam rotate / mirror ───────────────────────────────────────────────────
  if (typeof stored.cameraRotation === 'number') {
    // Rotation is restored via setRotation; we cycle by 90° from 0 to match.
    while (getRotation() !== ((stored.cameraRotation % 360) + 360) % 360) {
      cycleRotation();
      if (getRotation() === 0) break; // safety
    }
    btnCamRotate.textContent = `rot ${getRotation()}°`;
    btnCamRotate.classList.toggle('active', getRotation() !== 0);
  }
  if (typeof stored.mirrorMode === 'boolean' && stored.mirrorMode !== getMirror()) {
    toggleMirror();
  }
  btnCamMirror.classList.toggle('active', getMirror());
  // Re-fit the split camera box to the restored rotation (applySplit above ran
  // before rotation was restored, so it saw rotation 0).
  syncSplitCameraBox();
  btnCamRotate.addEventListener('click', () => {
    const r = cycleRotation();
    echo.log(`qualia.cam.rotate(${r})`);
    btnCamRotate.textContent = `rot ${r}°`;
    btnCamRotate.classList.toggle('active', r !== 0);
    syncSplitCameraBox();
    settings.save();
  });
  btnCamMirror.addEventListener('click', () => {
    const m = toggleMirror();
    echo.log(`qualia.cam.mirror(${m})`);
    btnCamMirror.classList.toggle('active', m);
    settings.save();
  });
  // Code-API rotate/mirror: same engine call, plus the button paint + save the
  // buttons do, so the chrome reflects what code set.
  function setCamRotationUI(deg) {
    setRotation(deg);
    btnCamRotate.textContent = `rot ${getRotation()}°`;
    btnCamRotate.classList.toggle('active', getRotation() !== 0);
    syncSplitCameraBox();
    settings.save();
  }
  function setCamMirrorUI(on) {
    setMirror(!!on);
    btnCamMirror.classList.toggle('active', getMirror());
    settings.save();
  }

  // ── Video-preview touch gestures ─────────────────────────────────────────
  // The preview rectangle is a busy little control surface. To keep the
  // chrome out of the way, we layer gestures onto the same element:
  //   - single tap   → NOTHING, deliberately. In size-full the preview IS
  //                    the background, so stray clicks used to cycle the
  //                    camera away mid-set. Every action is an explicit
  //                    gesture now; the topbar cam button + C key remain.
  //   - double-tap   → cycle cam size (the video-player fullscreen idiom —
  //                    hard to hit by accident, and rapid taps keep firing
  //                    so walking all four sizes stays quick)
  //   - long-press   → flip front/back / next camera (per-device transforms
  //                    make this safe to hit mid-set)
  //   - drag         → reposition (persisted)
  // The camera picker lost its long-press shortcut in the reshuffle — it
  // stays in the topbar camera popover, and repeated long-presses walk the
  // devices anyway.
  // PointerEvents handle mouse + touch + pen uniformly, but only on
  // browsers ≥ 2018. On any environment without them the user still has
  // every action via the topbar buttons and the cam-card's flip button.
  const TAP_TIMEOUT_MS  = 280;   // window for second tap to upgrade to dbl-tap
  const TAP_MAX_MOVE_PX = 10;    // jitter floor before we call it a drag
  const LONG_PRESS_MS   = 550;   // press-and-hold flips front/back camera
  const LONG_PRESS_MOVE = 8;     // movement before the long-press is cancelled
  let lastTapTime = 0;
  let pressStartT = 0;
  let pressStartX = 0, pressStartY = 0;
  let didDrag = false;
  let didLongPress = false;
  let dragStartOffset = null;
  let longPressT = null;
  // Two-finger pinch ON the preview → hardware zoom (mirrors the canvas pinch,
  // but the canvas handler deliberately ignores #video, so the preview needs
  // its own). Active pointers on the video element, tracked by pointerId.
  const videoPointers = new Map();
  let videoPinching = false;
  let videoPinchInitDist = 0;
  let videoPinchInitZoom = 1;
  let videoPinchMin = 1, videoPinchMax = 1;

  function applyVideoOffset() {
    if (!videoEl.classList.contains('visible')) return;
    if (videoEl.classList.contains('size-full')) return; // no offset in full
    if (splitMode !== 'off') return; // panel mode owns the camera geometry
    // The base anchor is bottom/right. Positive dx pushes left, dy pushes up.
    // We update both bottom & right to keep the existing CSS as the base.
    const isMobile   = window.matchMedia('(max-width: 768px)').matches;
    const baseBottom = isMobile ? 0.5 : 1.25; // rem
    const baseRight  = baseBottom;
    // On mobile, lift the default anchor above the fixed panel-tabs bar
    // (matches the CSS rule for #video.visible). Without this, dragging
    // the preview snaps it back down behind the tab bar.
    const tabsLift = isMobile ? ' + var(--tabs-h, 2.4rem) + 0.4rem' : '';
    videoEl.style.bottom = `calc(${baseBottom}rem${tabsLift} + ${videoOffset.dy}px)`;
    videoEl.style.right  = `calc(${baseRight}rem + ${videoOffset.dx}px)`;
  }

  function clampVideoOffset() {
    // Keep at least 32px of the preview on-screen so a stray drag can't lose
    // it past the viewport edge.
    if (!videoEl) return;
    const rect = videoEl.getBoundingClientRect();
    const maxDx = Math.max(0, window.innerWidth  - 32);
    const maxDy = Math.max(0, window.innerHeight - 32);
    videoOffset.dx = Math.max(0, Math.min(maxDx, videoOffset.dx));
    videoOffset.dy = Math.max(0, Math.min(maxDy, videoOffset.dy));
    void rect; // referenced for future viewport-aware clamping logic
  }

  if (stored.videoPos && typeof stored.videoPos.dx === 'number' && typeof stored.videoPos.dy === 'number') {
    videoOffset = { dx: stored.videoPos.dx, dy: stored.videoPos.dy };
  }
  // Reapply offset on resize / orientation change so the pip stays visible.
  // In split mode the panels are vw/dvh fractions that follow the viewport on
  // their own, but the fx backing buffer needs a manual re-sync (the
  // ResizeObserver watches the full-width host, not the fixed canvas) and the
  // overlay needs its stage rect recomputed.
  window.addEventListener('resize', () => {
    clampVideoOffset();
    applyVideoOffset();
    if (splitMode !== 'off') { core.refreshSize(); overlay.refreshSize(); syncSplitCameraBox(); }
  });
  applyVideoOffset();

  function onPointerDown(ev) {
    if (!videoEl.classList.contains('visible')) return;
    try { videoEl.setPointerCapture?.(ev.pointerId); } catch {}
    videoPointers.set(ev.pointerId, { x: ev.clientX, y: ev.clientY });

    // Second finger down → this is a pinch, not a tap/drag. Tear down any
    // single-finger gesture-in-progress and arm pinch-zoom (only when the lens
    // exposes hardware zoom; otherwise it silently no-ops, same as the canvas
    // pinch on iOS Safari / non-zoomable USB cams).
    if (videoPointers.size === 2) {
      if (longPressT)  { clearTimeout(longPressT);  longPressT  = null; }
      lastTapTime = 0;            // a pinch shouldn't complete a double-tap
      videoEl.classList.remove('dragging');
      didDrag = false;
      pressStartT = 0;            // disarm the single-finger tap classifier
      const pts = [...videoPointers.values()];
      videoPinchInitDist = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
      const caps = pose.getZoomCaps?.();
      if (caps && caps.max > caps.min) {
        videoPinching = true;
        videoPinchInitZoom = lastZoomValue;
        videoPinchMin = caps.min;
        videoPinchMax = caps.max;
      } else {
        videoPinching = false;
      }
      return;
    }

    // Single finger → tap / drag / long-press flow.
    pressStartT = performance.now();
    pressStartX = ev.clientX; pressStartY = ev.clientY;
    didDrag = false;
    didLongPress = false;
    dragStartOffset = { dx: videoOffset.dx, dy: videoOffset.dy };
    // Long-press flips front/back (or steps to the next camera). Armed in
    // size-full too — with single-tap inert there's no tap-to-escape for it
    // to block, and holding the fullscreen feed to switch cameras is the
    // natural stage move (drag stays meaningless in full; applyVideoOffset
    // no-ops there).
    longPressT = setTimeout(() => {
      if (didDrag) return;
      didLongPress = true;
      hapticPulse(20);
      flipCameraFacing();
    }, LONG_PRESS_MS);
  }

  function onPointerMove(ev) {
    const vp = videoPointers.get(ev.pointerId);
    if (vp) { vp.x = ev.clientX; vp.y = ev.clientY; }

    // Pinch branch — two fingers on the preview drive hardware zoom.
    if (videoPointers.size === 2) {
      if (!videoPinching) return;
      const pts = [...videoPointers.values()];
      const dist = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
      if (Math.abs(dist - videoPinchInitDist) > PINCH_MIN_MOVE_PX) {
        const ratio = dist / Math.max(videoPinchInitDist, 1);
        const target = Math.max(videoPinchMin, Math.min(videoPinchMax, videoPinchInitZoom * ratio));
        applyPinchZoom(target); // shared with the canvas pinch (throttled, updates the slider)
      }
      return;
    }

    // Single-finger drag.
    if (!pressStartT) return;
    const dx = ev.clientX - pressStartX;
    const dy = ev.clientY - pressStartY;
    if (!didDrag && Math.hypot(dx, dy) > TAP_MAX_MOVE_PX) {
      didDrag = true;
      lastTapTime = 0;   // a drag shouldn't complete a double-tap
      videoEl.classList.add('dragging');
      if (longPressT) { clearTimeout(longPressT); longPressT = null; }
    }
    if (didDrag) {
      // Bottom-right anchor → moving right/down decreases dx/dy.
      videoOffset.dx = (dragStartOffset?.dx ?? 0) - dx;
      videoOffset.dy = (dragStartOffset?.dy ?? 0) - dy;
      clampVideoOffset();
      applyVideoOffset();
    }
  }

  function onPointerUp(ev) {
    const wasPinch = videoPinching;
    if (ev) videoPointers.delete(ev.pointerId);
    // A pinch finger lifted — persist the zoom once we drop below two fingers,
    // and swallow the leftover finger so its own lift can't fire a stray tap.
    if (wasPinch) {
      if (videoPointers.size < 2) {
        videoPinching = false;
        pose.setZoom(lastZoomValue);
        settings.save();
      }
      pressStartT = 0;
      return;
    }
    if (!pressStartT) return;
    if (longPressT) { clearTimeout(longPressT); longPressT = null; }
    const elapsed = performance.now() - pressStartT;
    pressStartT = 0;
    if (didDrag) {
      videoEl.classList.remove('dragging');
      settings.save();
      return;
    }
    if (didLongPress) return;
    if (elapsed > LONG_PRESS_MS) return;
    // Tap path. A single tap is inert (see the gesture map above); a second
    // tap inside the window cycles the size, and every FURTHER tap in
    // cadence fires too, so tap-tap-tap-tap walks small → large → full →
    // hidden without pausing between pairs.
    const now = performance.now();
    const isDoubleTap = (now - lastTapTime) < TAP_TIMEOUT_MS;
    lastTapTime = now;
    if (isDoubleTap) {
      hapticPulse(15);
      btnCamera.click();
    }
  }

  function onPointerCancel(ev) {
    if (ev) videoPointers.delete(ev.pointerId);
    if (videoPinching && videoPointers.size < 2) {
      videoPinching = false;
      pose.setZoom(lastZoomValue);
      settings.save();
    }
    if (longPressT) { clearTimeout(longPressT); longPressT = null; }
    pressStartT = 0;
    if (didDrag) {
      videoEl.classList.remove('dragging');
      settings.save();
    }
  }

  if (videoEl) {
    videoEl.addEventListener('pointerdown',   onPointerDown);
    videoEl.addEventListener('pointermove',   onPointerMove);
    videoEl.addEventListener('pointerup',     onPointerUp);
    videoEl.addEventListener('pointercancel', onPointerCancel);
    // Suppress the synthesized "click" the browser fires alongside touch /
    // mouse pointer events — we already dispatched our own action via
    // onPointerUp, and the click would re-trigger btnCamera through its
    // own listener, double-cycling the size.
    videoEl.addEventListener('click', (ev) => { ev.preventDefault(); ev.stopPropagation(); });
  }

  // ── Canvas-level touch gestures ──────────────────────────────────────────
  // Gestures on the empty canvas area (we ignore touches inside any UI
  // surface):
  //   - vertical swipe       → cycle to next / prev quale
  //   - two-finger tap       → toggle pause
  //   - pinch                → drive camera zoom (when hardware caps allow)
  //   - double-tap           → toggle zen mode (chrome on/off)
  //   - long-press           → open the quick-action menu at the touch point
  //
  // Single-finger horizontal motion is reserved for the future. Pointer
  // capture is on the body so a swipe that crosses onto the topbar still
  // completes — swipes on phones often overshoot.
  const SWIPE_MIN_PX     = 60;     // total distance to count as a swipe
  const SWIPE_AXIS_RATIO = 1.6;    // |dy| > |dx| * ratio for vertical
  const TWO_FINGER_TAP_MS = 220;
  const TWO_FINGER_TAP_MOVE = 18;  // total finger-1 movement during the tap
  const PINCH_MIN_MOVE_PX = 8;     // distance change before we treat as pinch

  // Active touches by pointerId. Excludes mouse + pen — those have their own
  // interaction model and we don't want a stray right-click to count.
  const canvasPointers = new Map();
  let pinchInitialDist = 0;
  let pinchInitialZoom = 1;
  let pinchInitialMin  = 1;
  let pinchInitialMax  = 1;
  let canvasGestureStartT = 0;
  let canvasGestureMaxFingers = 0;
  let canvasGestureDidPinch = false;
  let canvasLongPressT = null;      // single-finger hold → quick-action menu
  let canvasLongPressFired = false; // hold opened the menu → swallow the tap
  let canvasLastTapT = 0;           // double-tap the canvas → toggle zen

  function pointInUiZone(x, y) {
    // Pull the element under the touch and check if it lives inside any of
    // our HUD surfaces. Using elementFromPoint instead of event.target lets
    // a swipe that ENDS over the topbar still register as "started on the
    // canvas" — only the start position decides.
    const el = document.elementFromPoint(x, y);
    if (!el) return false;
    return !!el.closest('#topbar, #panel-stack, #panel-tabs, #strudel-panel, #sequencer-panel, #video, #zen-handle, #status-overlay, #cam-splitter, #qualia-logo-mark, #quick-menu, .qg-popover');
  }

  function onCanvasPointerDown(ev) {
    if (ev.pointerType !== 'touch') return;
    if (pointInUiZone(ev.clientX, ev.clientY)) return;
    canvasPointers.set(ev.pointerId, {
      x0: ev.clientX, y0: ev.clientY,
      x:  ev.clientX, y:  ev.clientY,
      t0: performance.now(),
    });
    canvasGestureMaxFingers = Math.max(canvasGestureMaxFingers, canvasPointers.size);
    if (canvasPointers.size === 1) {
      canvasGestureStartT = performance.now();
      canvasGestureDidPinch = false;
      canvasLongPressFired = false;
      // Arm the long-press → quick-menu. Cancelled by a drag (onCanvasPointerMove),
      // a second finger, or an early lift. Fires only if one finger is still down.
      const lx = ev.clientX, ly = ev.clientY;
      if (canvasLongPressT) clearTimeout(canvasLongPressT);
      canvasLongPressT = setTimeout(() => {
        canvasLongPressT = null;
        if (canvasPointers.size !== 1) return;
        canvasLongPressFired = true;
        openQuickMenu(lx, ly);
      }, LONG_PRESS_MS);
    }
    if (canvasPointers.size === 2) {
      // A second finger is a pinch, not a long-press — disarm the hold timer.
      if (canvasLongPressT) { clearTimeout(canvasLongPressT); canvasLongPressT = null; }
      // Initialize pinch baseline. We only run pinch-zoom when the camera
      // track exposes hardware zoom — capability check is cheap and means
      // the gesture silently no-ops on iOS Safari / non-zoomable USB cams.
      const [a, b] = [...canvasPointers.values()];
      pinchInitialDist = Math.hypot(a.x - b.x, a.y - b.y);
      const caps = pose.getZoomCaps?.();
      if (caps && caps.max > caps.min) {
        pinchInitialZoom = lastZoomValue;
        pinchInitialMin = caps.min;
        pinchInitialMax = caps.max;
      } else {
        pinchInitialZoom = 0; // sentinel: no zoom support
      }
    }
  }

  function onCanvasPointerMove(ev) {
    const p = canvasPointers.get(ev.pointerId);
    if (!p) return;
    p.x = ev.clientX; p.y = ev.clientY;
    // A moving finger is a swipe/drag, not a hold — cancel the pending long-press.
    if (canvasLongPressT && canvasPointers.size === 1 &&
        Math.hypot(p.x - p.x0, p.y - p.y0) > LONG_PRESS_MOVE) {
      clearTimeout(canvasLongPressT); canvasLongPressT = null;
    }
    if (canvasPointers.size === 2 && pinchInitialZoom > 0) {
      const [a, b] = [...canvasPointers.values()];
      const dist = Math.hypot(a.x - b.x, a.y - b.y);
      const delta = dist - pinchInitialDist;
      if (Math.abs(delta) > PINCH_MIN_MOVE_PX) {
        canvasGestureDidPinch = true;
        // Map pixel-space pinch to a zoom range. Each 200px ≈ full sweep
        // through the available zoom range; tuned so a comfortable pinch
        // covers most lenses' min→max in one motion.
        const ratio = dist / Math.max(pinchInitialDist, 1);
        const zoomRange = pinchInitialMax - pinchInitialMin;
        const target = Math.max(
          pinchInitialMin,
          Math.min(pinchInitialMax, pinchInitialZoom * ratio)
        );
        // Throttle the actual track update to ~30Hz; the slider updates
        // every move so the visual stays responsive.
        applyPinchZoom(target);
        void zoomRange;
      }
    }
  }

  let _lastPinchApplyT = 0;
  function applyPinchZoom(value) {
    lastZoomValue = value;
    if (camZoomInput) {
      camZoomInput.value = String(value);
      if (camZoomVal) camZoomVal.textContent = `${value.toFixed(1)}×`;
    }
    const now = performance.now();
    if (now - _lastPinchApplyT < 33) return;
    _lastPinchApplyT = now;
    pose.setZoom(value);
  }

  function onCanvasPointerUp(ev) {
    const p = canvasPointers.get(ev.pointerId);
    if (!p) return;
    canvasPointers.delete(ev.pointerId);
    if (canvasLongPressT) { clearTimeout(canvasLongPressT); canvasLongPressT = null; }
    // All fingers up: final classification.
    if (canvasPointers.size === 0) {
      const elapsed = performance.now() - canvasGestureStartT;
      if (canvasLongPressFired) {
        // The hold already opened the quick menu — consume this gesture whole.
      } else if (canvasGestureDidPinch) {
        // Persist the pinched zoom on lift; per-frame applyPinchZoom already
        // sent intermediate values to the track.
        pose.setZoom(lastZoomValue);
        settings.save();
      } else if (canvasGestureMaxFingers === 2 && elapsed < TWO_FINGER_TAP_MS) {
        const dx = Math.abs(p.x - p.x0), dy = Math.abs(p.y - p.y0);
        if (dx + dy < TWO_FINGER_TAP_MOVE) {
          hapticPulse(12);
          btnPause.click();
        }
      } else if (canvasGestureMaxFingers === 1) {
        const dx = p.x - p.x0, dy = p.y - p.y0;
        if (Math.abs(dy) >= SWIPE_MIN_PX && Math.abs(dy) > Math.abs(dx) * SWIPE_AXIS_RATIO) {
          hapticPulse(15);
          // Up = next quale (forward), Down = previous. Same direction
          // semantics as a music app's "next track" gesture.
          const ids = mesh.ids();
          if (ids.length > 1) {
            const cur = core.activeId();
            const i = ids.indexOf(cur || ids[0]);
            const step = dy < 0 ? 1 : -1;
            const nextId = ids[(i + step + ids.length) % ids.length];
            quantizedSceneChange(() => {
              runSceneTransition();
              core.setActive(nextId).catch(err => console.error('[qualia] swipe setActive failed:', err));
            });
          }
        } else if (Math.abs(dx) + Math.abs(dy) < TAP_MAX_MOVE_PX) {
          // A stationary single-finger tap. Two within the tap window toggle
          // zen — the mobile twin of the desktop double-click-to-zen gesture.
          const now = performance.now();
          if (now - canvasLastTapT < TAP_TIMEOUT_MS) {
            canvasLastTapT = 0;
            hapticPulse(15);
            setZen(!core.isZen());
          } else {
            canvasLastTapT = now;
          }
        }
      }
      canvasGestureMaxFingers = 0;
      canvasGestureDidPinch = false;
      canvasLongPressFired = false;
    }
  }

  document.body.addEventListener('pointerdown',   onCanvasPointerDown);
  document.body.addEventListener('pointermove',   onCanvasPointerMove);
  document.body.addEventListener('pointerup',     onCanvasPointerUp);
  document.body.addEventListener('pointercancel', onCanvasPointerUp);

  // ── Quick-action menu ────────────────────────────────────────────────────
  // Summoned by the canvas long-press (touch) or a right-click (desktop) at
  // the gesture point. A floating pad of the controls a performer reaches for
  // mid-set when the keyboard is out of reach. Each item just proxies an
  // existing control's click, so behaviour stays identical to the topbar.
  const quickMenu = document.getElementById('quick-menu');
  let quickMenuOpen = false;

  function stepFx(step) {
    const ids = mesh.ids();
    if (ids.length < 2) return;
    const cur = core.activeId();
    const i = ids.indexOf(cur || ids[0]);
    const nextId = ids[(i + step + ids.length) % ids.length];
    quantizedSceneChange(() => {
      runSceneTransition();
      core.setActive(nextId).catch(err => console.error('[qualia] quick-menu setActive failed:', err));
    });
  }

  function quickMenuAction(action) {
    switch (action) {
      case 'zen':        setZen(!core.isZen()); break;
      case 'pause':      btnPause.click(); break;
      case 'fullscreen': document.getElementById('btn-fullscreen')?.click(); break;
      case 'blackout':   document.getElementById('btn-blackout')?.click(); break;
      case 'record':     document.getElementById('btn-record')?.click(); break;
      case 'strudel':    document.getElementById('btn-strudel')?.click(); break;
      case 'strudel-fs':
        // Fullscreen editor (the phone-reachable ⇧X): open the panel first
        // if it's hidden, then flip the mode.
        if (!strudel.isOpen()) document.getElementById('btn-strudel')?.click();
        strudel.setFullscreenEditor?.(!strudel.getFullscreenEditor?.());
        break;
      case 'fx-prev':    stepFx(-1); break;
      case 'fx-next':    stepFx(1); break;
      case 'camera':
        // Bring the camera back: turn it on if off, otherwise cycle its size
        // (which un-hides a preview that was cycled to 'hidden' — the one state
        // a plain tap can't escape, since a hidden preview isn't interactive).
        if (poseSelect.value === 'off') {
          poseSelect.value = 'camera';
          poseSelect.dispatchEvent(new Event('change'));
        } else {
          btnCamera.click();
        }
        break;
    }
  }

  function openQuickMenu(x, y) {
    if (!quickMenu) return;
    quickMenuOpen = true;
    quickMenu.classList.remove('hidden');
    quickMenu.setAttribute('aria-hidden', 'false');
    // Un-hidden first so getBoundingClientRect reports real dimensions; the
    // browser paints once after this handler, so setting left/top synchronously
    // here means the first paint already lands the menu at the clamped point.
    const rect = quickMenu.getBoundingClientRect();
    const pad = 8;
    const left = Math.max(pad, Math.min(window.innerWidth  - rect.width  - pad, x - rect.width  / 2));
    const top  = Math.max(pad, Math.min(window.innerHeight - rect.height - pad, y - rect.height / 2));
    quickMenu.style.left = `${left}px`;
    quickMenu.style.top  = `${top}px`;
    hapticPulse(20);
  }

  function closeQuickMenu() {
    if (!quickMenu || !quickMenuOpen) return;
    quickMenuOpen = false;
    quickMenu.classList.add('hidden');
    quickMenu.setAttribute('aria-hidden', 'true');
  }

  quickMenu?.addEventListener('click', (ev) => {
    const item = ev.target.closest('.qm-item');
    if (!item) return;
    ev.preventDefault();
    ev.stopPropagation();
    closeQuickMenu();
    quickMenuAction(item.dataset.action);
  });

  // Dismiss on any pointer that lands outside the open menu, and swallow that
  // pointer so it can't also start a canvas gesture. Capture phase so we run
  // before the body-level canvas handlers.
  document.addEventListener('pointerdown', (ev) => {
    if (!quickMenuOpen) return;
    if (ev.target.closest?.('#quick-menu')) return;
    closeQuickMenu();
    ev.stopPropagation();
  }, true);

  // Desktop: right-click the empty visualizer background → quick menu. Real UI,
  // text fields, and modal context menus are left to the native menu.
  document.addEventListener('contextmenu', (ev) => {
    if (ev.target.closest?.('#quick-menu')) { ev.preventDefault(); return; }
    // A component already claimed this right-click with its own menu (the rig
    // looper's per-track trim/delete menu calls preventDefault on its canvas).
    // Without this the quick menu (z90) opened on top of it (z40) and the
    // track menu was unreachable.
    if (ev.defaultPrevented) return;
    // Camera preview: the native <video> menu (Loop / Save video frame / PiP)
    // is never what we want on stage — and in size-full or split mode the
    // preview covers most of the viewport, so without this every right-click
    // landed on the browser menu. Quick menu instead, at every size.
    if (ev.target.closest?.('#video')) {
      ev.preventDefault();
      openQuickMenu(ev.clientX, ev.clientY);
      return;
    }
    if (pointInUiZone(ev.clientX, ev.clientY)) return;
    if (ev.target.closest?.('button, a, select, input, textarea, label, .ctrl-btn, .qp-toggle, [contenteditable], [role="dialog"], [role="menu"]')) return;
    ev.preventDefault();
    openQuickMenu(ev.clientX, ev.clientY);
  });

  document.addEventListener('keydown', (ev) => {
    if (ev.key === 'Escape' && quickMenuOpen) { closeQuickMenu(); }
  });

  // Light haptic on every toggle button tap. Delegated, capture phase so we
  // fire even when the click handler stops propagation. Filtered to .ctrl-btn
  // / .qp-toggle so plain text and selects don't buzz.
  document.body.addEventListener('click', (e) => {
    const btn = e.target.closest('.ctrl-btn, .qp-toggle');
    if (!btn) return;
    // Skip the (large) source link — it's an external nav, not a state toggle.
    if (btn.tagName === 'A') return;
    hapticPulse(6);
  }, true);

  // ── Pose count ────────────────────────────────────────────────────────────
  posesSelect.value = String(pose.getNumPoses());
  posesSelect.addEventListener('change', async () => {
    const n = parseInt(posesSelect.value, 10);
    echo.log(`qualia.pose.poses(${n})`);
    await pose.setNumPoses(n);
    settings.save();
  });

  // ── Overlay toggles (skeleton / sparks / aura / ripples / ASCII) ─────────
  // Layer buttons by option key, so code-driven writes (qualia.overlay, code
  // mode) can repaint the right one — see setOverlay below.
  const overlayBtns = {};
  function wireOverlayToggle(btn, key) {
    if (!btn) return;
    overlayBtns[key] = btn;
    btn.classList.toggle('active', overlay.getOption(key));
    btn.addEventListener('click', () => {
      const v = !overlay.getOption(key);
      overlay.setOption(key, v);
      btn.classList.toggle('active', v);
      settings.save();
      // api-echo (training mode): the layer names are the least guessable ids
      // in the surface ('ripples', not 'layers') — teach the real call.
      echo.log(`qualia.overlay('${key}', ${v})`);
    });
  }
  // Mosh / edge card lookups must happen before the overlay-toggle wiring
  // below, because syncPostBtns toggles their visibility.
  const moshCard = document.getElementById('mosh-card');
  const edgeCard = document.getElementById('edge-card');
  const asciiCard = document.getElementById('ascii-card');
  const stitchCard = document.getElementById('stitch-card');
  const voxelCard  = document.getElementById('voxel-card');

  wireOverlayToggle(btnSkel,    'skeleton');
  wireOverlayToggle(btnSparks,  'sparks');
  wireOverlayToggle(btnAura,    'aura');
  wireOverlayToggle(btnNightcall, 'nightcall');
  wireOverlayToggle(btnHands,   'hands');
  wireOverlayToggle(btnRipples, 'ripples');
  wireOverlayToggle(btnCrawler, 'crawler');
  wireOverlayToggle(btnDuoRings,  'duoRings');
  wireOverlayToggle(btnDuoStrips, 'duoStrips');
  /** Code-side layer write: same as a click (button repaint + persist). */
  function setOverlay(key, on) {
    overlay.setOption(key, !!on);
    overlayBtns[key]?.classList.toggle('active', !!overlay.getOption(key));
    settings.save();
  }

  // ── Crawler card — tunables for the procedural spider layer ─────────────
  // Same show-while-on + slider/select/toggle pattern as the logo card; the
  // overlay reads crawlerConfig each frame so writes land on the next paint.
  const crawlerCard = document.getElementById('crawler-card');
  const crawlerCardSyncFns = [];
  function syncCrawlerCard() {
    if (crawlerCard) crawlerCard.style.display = overlay.getOption('crawler') ? '' : 'none';
    for (const fn of crawlerCardSyncFns) fn();
  }
  btnCrawler?.addEventListener('click', syncCrawlerCard);
  function wireCrawlerSlider(qpId, key, fmt = (v) => v.toFixed(2)) {
    const row = document.querySelector(`[data-qp="${qpId}"]`);
    if (!row) return;
    const input = row.querySelector('input[type=range]');
    const val   = row.querySelector('.qp-val');
    const paint = () => {
      const v = overlay.getCrawlerConfig()[key];
      input.value = String(v);
      val.textContent = fmt(v);
    };
    paint();
    crawlerCardSyncFns.push(paint);
    input.addEventListener('input', () => {
      const v = parseFloat(input.value);
      overlay.setCrawlerConfig({ [key]: v });
      val.textContent = fmt(v);
      settings.save();
      echoCfg('qualia.crawler', key, v);
    });
  }
  function wireCrawlerSelect(selId, key, parse = (v) => v) {
    const sel = document.getElementById(selId);
    if (!sel) return;
    const paint = () => { sel.value = String(overlay.getCrawlerConfig()[key]); };
    paint();
    crawlerCardSyncFns.push(paint);
    sel.addEventListener('change', () => {
      overlay.setCrawlerConfig({ [key]: parse(sel.value) });
      paint();   // snap back if the overlay rejected it
      settings.save();
      echoCfg('qualia.crawler', key, overlay.getCrawlerConfig()[key]);
    });
  }
  function wireCrawlerToggle(id, key) {
    const btn = document.getElementById(id);
    if (!btn) return;
    const paint = () => {
      const on = overlay.getCrawlerConfig()[key] === true;
      btn.classList.toggle('active', on);
      btn.textContent = on ? 'on' : 'off';
    };
    paint();
    crawlerCardSyncFns.push(paint);
    btn.addEventListener('click', () => {
      overlay.setCrawlerConfig({ [key]: overlay.getCrawlerConfig()[key] !== true });
      paint();
      settings.save();
      echoCfg('qualia.crawler', key, overlay.getCrawlerConfig()[key]);
    });
  }
  wireCrawlerSelect('crawler-follow',  'follow');
  wireCrawlerSelect('crawler-count',   'count');
  wireCrawlerSelect('crawler-legs',    'legs', (v) => parseInt(v, 10));
  wireCrawlerSelect('crawler-body',    'body');
  wireCrawlerSlider('crawler-size',    'size');
  wireCrawlerSlider('crawler-speed',   'speed');
  wireCrawlerSlider('crawler-stride',  'stride');
  wireCrawlerSlider('crawler-anchor',  'anchor');
  wireCrawlerSlider('crawler-boxes',   'boxes');
  wireCrawlerSlider('crawler-box-size', 'boxSize');
  wireCrawlerSlider('crawler-reblit',  'reblit');
  wireCrawlerToggle('crawler-silk',    'silk');
  wireCrawlerToggle('crawler-code',    'code');
  wireCrawlerSlider('crawler-reactivity', 'reactivity');
  wireCrawlerSelect('crawler-quantize', 'quantize');
  wireCrawlerSelect('crawler-palette', 'palette');
  document.getElementById('btn-crawler-reset')?.addEventListener('click', (e) => {
    e.stopPropagation();   // don't collapse the card
    overlay.setCrawlerConfig({ ...CRAWLER_DEFAULTS });
    syncCrawlerCard();
    settings.save();
  });
  if (crawlerCard && typeof stored.crawlerCollapsed === 'boolean') {
    crawlerCard.classList.toggle('collapsed', stored.crawlerCollapsed);
  }
  syncCrawlerCard();

  // Spark shape — dots (classic) or the inlay icons (Emmons atoms /
  // Sho-Bud suits from icon-sprites.js) riding above the active quale.
  const sparkStyleSel = document.getElementById('spark-style-select');
  if (sparkStyleSel) {
    sparkStyleSel.value = overlay.getSparkStyle();
    sparkStyleSel.addEventListener('change', () => {
      overlay.setSparkStyle(sparkStyleSel.value);
      sparkStyleSel.value = overlay.getSparkStyle();   // snap back if rejected
      settings.save();
      echo.log(`qualia.sparkStyle(${fmtVal(overlay.getSparkStyle())})`);
    });
  }

  // ── Glitches: ascii / mosh / edge share the same multi-state semantics ──
  // (off / on / blip / flip). blip + flip react to hard kicks (see the
  // core.onFrame handler below). Glitches are independent of the auto-phase
  // styles — whatever mode is set here stays put while phases/palettes
  // rotate. Buttons cycle modes on click; the active class is bound to the
  // MODE so a glitch in 'on' always reads as active.
  let defaultGlitch = null;   // remembered 'on' winner, see captureDefaultGlitch
  const btnByGlitch = { ascii: btnAscii, mosh: btnMosh, edge: btnEdge, stitch: btnStitch, voxel: btnVoxel, negative: btnNegative };
  function refreshGlitchBtn(glitch) {
    const btn = btnByGlitch[glitch];
    if (!btn) return;
    const mode = glitchModes[glitch];
    btn.textContent = `${glitch} ${mode}`;
    btn.classList.toggle('active', mode !== 'off');
    btn.title = `${glitch} post-process — off / on / blip / flip — blip + flip react to hard kicks`;
  }
  function setGlitchMode(glitch, mode) {
    if (!GLITCH_MODES.includes(mode)) return;
    if (!GLITCH_KEYS.includes(glitch)) return;
    // Re-asserting the current mode is a no-op — a Strudel lane re-sends its
    // value every event, and resetting here would knock down a blip/flip the
    // last kick just put up.
    if (glitchModes[glitch] === mode) return;
    glitchModes[glitch] = mode;
    blipExpiresAt[glitch] = 0;
    // Sync overlay option: 'on' shows, reactive modes start hidden and
    // are toggled by the kick handler. 'off' hides. The overlay's internal
    // ascii/mosh/edge mutex keeps only one rendering at a time if the user
    // sets multiple to 'on'.
    overlay.setOption(glitch, mode === 'on');
    // Taking a showing glitch out of 'on' (or out of a live flip/blip) must
    // not leave the stage blank when another glitch is still 'on' — the
    // mutex hid it, so put the default back.
    if (mode !== 'on') restoreDefaultGlitch();
    refreshGlitchBtn(glitch);
    syncPostBtns();
    settings.save();
  }
  // The "default" post look: the glitch set to 'on' (the last-set one if
  // several are — the overlay mutex shows one at a time), else none. Blip /
  // flip glitches temporarily replace it via the mutex; this puts it back.
  function captureDefaultGlitch() {
    const shown = GLITCH_KEYS.find(g => overlay.getOption(g));
    if (shown && glitchModes[shown] === 'on') defaultGlitch = shown;
  }
  function restoreDefaultGlitch() {
    if (GLITCH_KEYS.some(g => overlay.getOption(g))) return;   // something is up
    const g = glitchModes[defaultGlitch] === 'on'
      ? defaultGlitch
      : GLITCH_KEYS.findLast(k => glitchModes[k] === 'on');
    if (g) overlay.setOption(g, true);
  }
  function cycleGlitchMode(glitch) {
    const i = GLITCH_MODES.indexOf(glitchModes[glitch]);
    const mode = GLITCH_MODES[(i + 1) % GLITCH_MODES.length];
    setGlitchMode(glitch, mode);
    // Button/hotkey/pad cycles are all user gestures — teach the call.
    echo.log(`qualia.glitch('${glitch}', '${mode}')`);
  }
  btnAscii.addEventListener('click', () => cycleGlitchMode('ascii'));
  btnMosh.addEventListener('click',  () => cycleGlitchMode('mosh'));
  btnEdge.addEventListener('click',  () => cycleGlitchMode('edge'));
  btnStitch?.addEventListener('click', () => cycleGlitchMode('stitch'));
  btnVoxel?.addEventListener('click',  () => cycleGlitchMode('voxel'));
  btnNegative?.addEventListener('click', () => cycleGlitchMode('negative'));

  // Sync each glitch button + its associated tunable card with current
  // state. Tunable cards are shown when the glitch is in any non-'off'
  // mode so the user can dial the look while it's (or it'll be) live.
  function syncPostBtns() {
    for (const g of GLITCH_KEYS) refreshGlitchBtn(g);
    if (moshCard) moshCard.style.display = glitchModes.mosh !== 'off' ? '' : 'none';
    if (edgeCard) edgeCard.style.display = glitchModes.edge !== 'off' ? '' : 'none';
    if (asciiCard) asciiCard.style.display = glitchModes.ascii !== 'off' ? '' : 'none';
    if (stitchCard) stitchCard.style.display = glitchModes.stitch !== 'off' ? '' : 'none';
    if (voxelCard)  voxelCard.style.display  = glitchModes.voxel  !== 'off' ? '' : 'none';
  }

  // Roster of glitches included in auto-phase rotation. Computed live from
  // current modes — only 'on' glitches participate; off / blip / flip are
  // skipped (per spec: blip + flip stay reactive on their own; off stays off).
  // Mosh slider wiring — every input writes back into the overlay's
  // moshConfig. The overlay reads its own state each frame so changes
  // take effect on the next paint without further plumbing.
  function wireMoshSlider(qpId, key, fmt = (v) => v.toFixed(2)) {
    const row = document.querySelector(`[data-qp="${qpId}"]`);
    if (!row) return;
    const input = row.querySelector('input[type=range]');
    const val   = row.querySelector('.qp-val');
    const initial = overlay.getMoshConfig()[key];
    input.value = String(initial);
    val.textContent = fmt(initial);
    input.addEventListener('input', () => {
      const v = parseFloat(input.value);
      overlay.setMoshConfig({ [key]: v });
      val.textContent = fmt(v);
      settings.save();
      echoCfg('qualia.mosh', key, v);
    });
  }
  wireMoshSlider('mosh-intensity', 'intensity');
  wireMoshSlider('mosh-smear',     'smear');
  wireMoshSlider('mosh-heal',      'heal');
  wireMoshSlider('mosh-cycle',     'cycle',      (v) => v > 0 ? `${v.toFixed(1)}s` : 'never');
  wireMoshSlider('mosh-glitch',    'glitchRate');
  wireMoshSlider('mosh-colorful',  'colorful');
  wireMoshSlider('mosh-block',     'blockSize',  (v) => `${Math.round(v)}px`);
  wireMoshSlider('mosh-split',     'colorSplit', (v) => `${Math.round(v)}px`);
  // Restore the mosh-card collapse + show state from settings.
  if (typeof stored.moshCollapsed === 'boolean') {
    moshCard.classList.toggle('collapsed', stored.moshCollapsed);
  }

  // Edge-detect slider wiring — same pattern as mosh, just talks to
  // overlay.setEdgeConfig instead.
  function wireEdgeSlider(qpId, key, fmt = (v) => v.toFixed(2)) {
    const row = document.querySelector(`[data-qp="${qpId}"]`);
    if (!row) return;
    const input = row.querySelector('input[type=range]');
    const val   = row.querySelector('.qp-val');
    const initial = overlay.getEdgeConfig()[key];
    input.value = String(initial);
    val.textContent = fmt(initial);
    input.addEventListener('input', () => {
      const v = parseFloat(input.value);
      overlay.setEdgeConfig({ [key]: v });
      val.textContent = fmt(v);
      settings.save();
      echoCfg('qualia.edge', key, v);
    });
  }
  wireEdgeSlider('edge-intensity', 'intensity');
  wireEdgeSlider('edge-threshold', 'threshold');
  wireEdgeSlider('edge-thickness', 'thickness');
  wireEdgeSlider('edge-glow',      'glow');
  if (edgeCard && typeof stored.edgeCollapsed === 'boolean') {
    edgeCard.classList.toggle('collapsed', stored.edgeCollapsed);
  }

  // ASCII card — colour-mode chips + vivid / cell sliders. syncAsciiCard
  // repaints it from the overlay (after a qualem recall or a code-API write).
  const asciiCardSyncFns = [];
  function syncAsciiCard() { for (const fn of asciiCardSyncFns) fn(); }
  function wireAsciiSlider(qpId, key, fmt = (v) => v.toFixed(2)) {
    const row = document.querySelector(`[data-qp="${qpId}"]`);
    if (!row) return;
    const input = row.querySelector('input[type=range]');
    const val   = row.querySelector('.qp-val');
    const paint = () => {
      const v = overlay.getAsciiConfig()[key];
      input.value = String(v);
      val.textContent = fmt(v);
    };
    paint();
    asciiCardSyncFns.push(paint);
    input.addEventListener('input', () => {
      overlay.setAsciiConfig({ [key]: parseFloat(input.value) });
      paint();
      settings.save();
      echoCfg('qualia.ascii', key, overlay.getAsciiConfig()[key]);
    });
  }
  wireAsciiSlider('ascii-vivid', 'vivid');
  wireAsciiSlider('ascii-cell',  'cell', (v) => `${Math.round(v)}px`);
  {
    const chips = [...document.querySelectorAll('#ascii-card [data-ascii-color]')];
    const paint = () => {
      const cur = overlay.getAsciiConfig().color;
      for (const b of chips) b.classList.toggle('active', b.dataset.asciiColor === cur);
      // vivid only means something for true-colour mode.
      const vividRow = document.querySelector('[data-qp="ascii-vivid"]');
      if (vividRow) vividRow.style.display = cur === 'color' ? '' : 'none';
    };
    paint();
    asciiCardSyncFns.push(paint);
    for (const b of chips) {
      b.addEventListener('click', () => {
        overlay.setAsciiConfig({ color: b.dataset.asciiColor });
        paint();
        settings.save();
        echo.log(`qualia.ascii({ color: '${b.dataset.asciiColor}' })`);
      });
    }
  }
  if (asciiCard && typeof stored.asciiCollapsed === 'boolean') {
    asciiCard.classList.toggle('collapsed', stored.asciiCollapsed);
  }

  // Stitch wiring — sliders like mosh/edge, plus a palette cycler button
  // and the free-text word list for the pill scatter.
  function wireStitchSlider(qpId, key, fmt = (v) => v.toFixed(2)) {
    const row = document.querySelector(`[data-qp="${qpId}"]`);
    if (!row) return;
    const input = row.querySelector('input[type=range]');
    const val   = row.querySelector('.qp-val');
    const initial = overlay.getStitchConfig()[key];
    input.value = String(initial);
    val.textContent = fmt(initial);
    input.addEventListener('input', () => {
      const v = parseFloat(input.value);
      overlay.setStitchConfig({ [key]: v });
      val.textContent = fmt(v);
      settings.save();
      echoCfg('qualia.stitch', key, v);
    });
  }
  wireStitchSlider('stitch-cell',     'cellSize', (v) => `${Math.round(v)}px`);
  wireStitchSlider('stitch-amount',   'stitch');
  wireStitchSlider('stitch-focus',    'focus');
  wireStitchSlider('stitch-wordrate', 'wordRate');
  const STITCH_PALETTES = ['tatreez', 'theme', 'mono'];
  const stitchPaletteBtn = document.getElementById('stitch-palette');
  if (stitchPaletteBtn) {
    stitchPaletteBtn.textContent = overlay.getStitchConfig().palette;
    stitchPaletteBtn.addEventListener('click', () => {
      const cur = overlay.getStitchConfig().palette;
      const next = STITCH_PALETTES[(STITCH_PALETTES.indexOf(cur) + 1) % STITCH_PALETTES.length];
      overlay.setStitchConfig({ palette: next });
      stitchPaletteBtn.textContent = next;
      settings.save();
      echoCfg('qualia.stitch', 'palette', next);
    });
  }
  const stitchWordsInput = document.getElementById('stitch-words');
  if (stitchWordsInput) {
    stitchWordsInput.value = overlay.getStitchConfig().words;
    stitchWordsInput.addEventListener('input', () => {
      overlay.setStitchConfig({ words: stitchWordsInput.value });
      settings.save();
      echoCfg('qualia.stitch', 'words', stitchWordsInput.value);
    });
  }
  if (stitchCard && typeof stored.stitchCollapsed === 'boolean') {
    stitchCard.classList.toggle('collapsed', stored.stitchCollapsed);
  }

  // Voxel wiring — same slider pattern. Each row keeps a resync fn so a
  // qualem recall repaints the sliders from the recalled config.
  const voxelSliderSyncs = [];
  function wireVoxelSlider(qpId, key, fmt = (v) => v.toFixed(2)) {
    const row = document.querySelector(`[data-qp="${qpId}"]`);
    if (!row) return;
    const input = row.querySelector('input[type=range]');
    const val   = row.querySelector('.qp-val');
    const sync = () => {
      const v = overlay.getVoxelConfig()[key];
      input.value = String(v);
      val.textContent = fmt(v);
    };
    sync();
    voxelSliderSyncs.push(sync);
    input.addEventListener('input', () => {
      const v = parseFloat(input.value);
      overlay.setVoxelConfig({ [key]: v });
      val.textContent = fmt(v);
      settings.save();
      echoCfg('qualia.voxel', key, v);
    });
  }
  wireVoxelSlider('voxel-cell',   'cellSize', (v) => `${Math.round(v)}px`);
  wireVoxelSlider('voxel-depth',  'depth');
  wireVoxelSlider('voxel-cutoff', 'cutoff');
  wireVoxelSlider('voxel-gap',    'gap');
  wireVoxelSlider('voxel-smooth', 'smooth');
  wireVoxelSlider('voxel-tilt',   'tilt');
  wireVoxelSlider('voxel-orbit',  'orbit');
  wireVoxelSlider('voxel-speed',  'speed');
  wireVoxelSlider('voxel-zoom',   'zoom');
  wireVoxelSlider('voxel-react',  'react');
  wireVoxelSlider('voxel-fog',    'fog');
  document.getElementById('btn-voxel-reset')?.addEventListener('click', (e) => {
    e.stopPropagation();   // don't collapse the card
    overlay.setVoxelConfig({ ...VOXEL_DEFAULTS });
    for (const sync of voxelSliderSyncs) sync();
    settings.save();
  });
  if (voxelCard && typeof stored.voxelCollapsed === 'boolean') {
    voxelCard.classList.toggle('collapsed', stored.voxelCollapsed);
  }
  syncPostBtns();

  // ── Cam walk: button + tunables card ────────────────────────────────────
  // Simple on/off (no blip/flip — the walk carries its own beat response:
  // it re-aims on gated hard beats while on). Card shows while on, like the
  // mosh/edge cards.
  const walkCard = document.getElementById('walk-card');
  function refreshWalkBtn() {
    if (!btnWalk) return;
    btnWalk.textContent = `walk ${camWalkOn ? 'on' : 'off'}`;
    btnWalk.classList.toggle('active', camWalkOn);
  }
  function syncWalkCard() {
    if (walkCard) walkCard.style.display = camWalkOn ? '' : 'none';
  }
  function setCamWalkOn(on) {
    camWalkOn = !!on;
    camWalk.setEnabled(camWalkOn);
    refreshWalkBtn();
    syncWalkCard();
    settings.save();
  }
  btnWalk?.addEventListener('click', () => {
    const next = !camWalkOn;
    setCamWalkOn(next);
    echo.log(`qualia.cam.walk(${next})`);
  });
  refreshWalkBtn();
  syncWalkCard();

  // Walk slider wiring — same pattern as mosh/edge, talks to
  // camWalk.setConfig; the walk reads its config live so changes land on
  // the next tick. Every row registers a repaint fn so the reset button
  // can re-sync the whole card from config in one pass.
  const walkCardSyncFns = [];
  function wireWalkSlider(qpId, key, fmt = (v) => v.toFixed(2)) {
    const row = document.querySelector(`[data-qp="${qpId}"]`);
    if (!row) return;
    const input = row.querySelector('input[type=range]');
    const val   = row.querySelector('.qp-val');
    const paint = () => {
      const v = camWalk.getConfig()[key];
      input.value = String(v);
      val.textContent = fmt(v);
    };
    paint();
    walkCardSyncFns.push(paint);
    input.addEventListener('input', () => {
      const v = parseFloat(input.value);
      camWalk.setConfig({ [key]: v });
      val.textContent = fmt(v);
      settings.save();
      echoCfg('qualia.cam.walkConfig', key, v);
    });
  }
  wireWalkSlider('walk-drift',   'drift');
  wireWalkSlider('walk-zoom',    'zoom');
  wireWalkSlider('walk-rotate',  'rotate');
  wireWalkSlider('walk-punch',   'punch');
  wireWalkSlider('walk-min-gap', 'minGapS', (v) => `${v.toFixed(1)}s`);
  wireWalkSlider('walk-max-gap', 'maxGapS', (v) => `${Math.round(v)}s`);
  // Layer-scope toggles — which optional layers ride the walk (walks) vs
  // stay screen-pinned (pinned). Stored inside the walk config so they
  // persist + travel in qualems with the rest of the walk state.
  function wireWalkScope(btnId, key) {
    const btn = document.getElementById(btnId);
    if (!btn) return;
    const paint = () => {
      const walks = camWalk.getConfig()[key] !== false;
      btn.classList.toggle('active', walks);
      btn.textContent = walks ? 'walks' : 'pinned';
    };
    paint();
    walkCardSyncFns.push(paint);
    btn.addEventListener('click', () => {
      camWalk.setConfig({ [key]: camWalk.getConfig()[key] === false });
      paint();
      settings.save();
      echoCfg('qualia.cam.walkConfig', key, camWalk.getConfig()[key] !== false);
    });
  }
  wireWalkScope('walk-scope-hydra', 'hydra');
  wireWalkScope('walk-scope-pose',  'pose');
  wireWalkScope('walk-scope-post',  'post');
  // Reset — restore every tunable + layer scope to the module defaults and
  // repaint the card. On/off state is left alone (matches the fx reset
  // button's "reset params, not presence" semantics).
  document.getElementById('btn-walk-reset')?.addEventListener('click', (ev) => {
    // Header button — stop the click reaching the qp-head collapse toggle.
    ev.stopPropagation();
    camWalk.setConfig({ ...CAM_WALK_DEFAULTS });
    walkCardSyncFns.forEach(fn => fn());
    settings.save();
  });
  if (walkCard && typeof stored.walkCollapsed === 'boolean') {
    walkCard.classList.toggle('collapsed', stored.walkCollapsed);
  }

  // ── Logo mark: button + tunables card ────────────────────────────────────
  // Same on/off + card pattern as the walk. The card also repaints from a
  // drag (custom position) via logoCardSyncFns, so the position select shows
  // 'custom' the moment the user drops the mark somewhere by hand.
  const logoCard = document.getElementById('logo-card');
  function refreshLogoBtn() {
    if (!btnLogo) return;
    btnLogo.textContent = `logo ${logoOn ? 'on' : 'off'}`;
    btnLogo.classList.toggle('active', logoOn);
  }
  function syncLogoCard() {
    if (logoCard) logoCard.style.display = logoOn ? '' : 'none';
  }
  function setLogoOn(on) {
    logoOn = !!on;
    logoMark.cancelPop();   // the performer's own logo sits at its placement, not mid horns-flight
    logoMark.setEnabled(logoOn);
    // GL context unavailable → the layer refuses to enable; reflect reality.
    logoOn = logoMark.isEnabled();
    refreshLogoBtn();
    syncLogoCard();
    settings.save();
  }
  btnLogo?.addEventListener('click', () => {
    setLogoOn(!logoOn);
    echo.log(`qualia.logo(${logoOn})`);
  });
  refreshLogoBtn();
  syncLogoCard();

  // ── Metal horns 🤘 — hand-gesture detection + reaction ───────────────────
  // Opt-in (pose menu / qualia.horns): while on, the pose worker ALSO runs
  // MediaPipe's HandLandmarker on the same captured frame (see
  // pose-worker.js — zero extra main-thread cost, second CPU inference in
  // the worker at half the pose cadence), and a held 🤘 fires the reaction:
  // a transient void* logo flash, a nightcall red-eyes flash on the
  // skeleton, an optional one-shot sample, and a `qualia:horns` window
  // event for anything else to ride. Off = the hand model is never even
  // fetched. Detection needs the camera on, like every other pose feature.
  let hornsLogoTimer = 0;
  let hornsSoundHinted = false;
  // Nightcall flash. Unlike the logo (whose user intent lives in the
  // separate `logoOn` variable), nightcall's user intent IS the overlay
  // option — so the flash tracks ownership: `hornsEyesOwned` means WE
  // turned the eyes on, and anything that reads the option for persistence
  // (settings snapshot, qualem capture) reports the underlying user state
  // via nightcallUserOn() so a mid-flash save can't freeze the transient
  // into stored state. (The owned/timer lets live with the other horns
  // state near the top of init — the snapshot closure needs them alive
  // during early restore.)
  //
  // Ownership is made airtight at the engine choke point: EVERY nightcall
  // write that isn't the flash's own — the pose-menu button, a
  // qualia.overlay() call, a pattern lane, a qualem recall — passes through
  // the setOption wrap below, which hands the wheel back (drops ownership
  // and the pending timer) BEFORE the write lands. So `owned` guarantees
  // "the only writer since the flash began was the flash itself": the
  // timeout can neither strand the eyes on nor claw back a state the
  // performer (or a recalled scene) chose mid-flash.
  function nightcallUserOn() {
    return hornsEyesOwned ? false : overlay.getOption('nightcall');
  }
  {
    const rawSetOption = overlay.setOption;
    overlay.setOption = (key, on) => {
      if (key === 'nightcall' && !hornsEyesWriting) {
        hornsEyesOwned = false;
        clearTimeout(hornsEyesTimer);
      }
      return rawSetOption(key, on);
    };
  }
  function hornsSetEyes(on) {
    hornsEyesWriting = true;
    try { overlay.setOption('nightcall', on); } finally { hornsEyesWriting = false; }
  }
  // The fingers overlay is a hand-model consumer like horns: every write to
  // the 'hands' option — button, qualia.overlay(), pattern lane, qualem
  // recall — re-evaluates the arming OR at the same choke point. (Wrapped
  // here, after the nightcall ownership wrap, so both observers compose.)
  {
    const rawSetOption = overlay.setOption;
    overlay.setOption = (key, on) => {
      const r = rawSetOption(key, on);
      if (key === 'hands') refreshHandsEnabled();
      return r;
    };
  }
  // The crawler card shows while the layer is on, whatever flipped it —
  // button, qualia.overlay('crawler'), a pattern lane, a qualem recall — so
  // observe the same choke point and repaint button + card.
  {
    const rawSetOption = overlay.setOption;
    overlay.setOption = (key, on) => {
      const r = rawSetOption(key, on);
      if (key === 'crawler') {
        btnCrawler?.classList.toggle('active', overlay.getOption('crawler'));
        syncCrawlerCard();
      }
      return r;
    };
  }
  // The throwing hand → a pop-out launch in stage CSS px: origin at the
  // raised fingertips, heading wrist → fingertips as drawn on screen (so
  // mirror / rotation / pose scale are all accounted for, exactly as the
  // skeleton and finger overlays place them). null → no usable hand.
  function hornsLaunch(hands) {
    const a = hornsAnchor(findHornsHand(hands, hornsDetector.thresholds()) || findHornsHand(hands));
    if (!a) return null;
    const st = getStageRect();
    const pf = core.field?.pose || {};
    const ps = pf.poseScale || 1, ox = pf.poseOffsetX || 0, oy = pf.poseOffsetY || 0;
    const map = (x, y) => lmToCanvas(0.5 + (x - 0.5) * ps + ox, 0.5 + (y - 0.5) * ps + oy, st.width, st.height);
    const [x, y] = map(a.x, a.y);
    const [wx, wy] = map(a.wx, a.wy);
    if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
    return { x, y, dx: x - wx, dy: y - wy };
  }
  function hornsFire(hands) {
    // Logo flash — straight through logoMark rather than setLogoOn so the
    // transient never touches persisted settings or the topbar button, and
    // can't fight a performer who already has the logo up. With logoAt
    // 'hand' (default) it pops out of the throwing hand and glides away from
    // the arm; a manual fire() (no hand) flashes at the usual placement.
    const ms = Math.max(0, +hornsConfig.logoMs || 0);
    if (ms > 0 && !logoOn) {
      const launch = hornsConfig.logoAt !== 'mark' ? hornsLaunch(hands) : null;
      if (launch) logoMark.popAt({ ...launch, ms });
      else logoMark.cancelPop();
      logoMark.setEnabled(true);
      clearTimeout(hornsLogoTimer);
      hornsLogoTimer = setTimeout(() => { if (!logoOn) logoMark.setEnabled(false); }, ms);
    }
    // Nightcall red eyes on the tracked skeleton for the same beat —
    // even with the pose-menu toggle off. Skipped when the performer
    // already runs nightcall (nothing to flash); the button state is left
    // alone, transient like the logo. ALSO skipped under the nightcall
    // THEME: overlay.js draws the eyes for the theme regardless of the
    // toggle ("the theme carries the tribute"), so a flash there is
    // invisible — and its later switch-off reads as the flash "sticking".
    const eyesMs = Math.max(0, +hornsConfig.eyesMs || 0);
    if (eyesMs > 0 && getTheme() !== 'nightcall' && !nightcallUserOn()) {
      hornsSetEyes(true);
      hornsEyesOwned = true;
      clearTimeout(hornsEyesTimer);
      hornsEyesTimer = setTimeout(() => {
        if (!hornsEyesOwned) return;
        hornsEyesOwned = false;
        hornsSetEyes(false);
      }, eyesMs);
    }
    // Sample one-shot through superdough (same path as the sounds-panel
    // preview button). An unregistered name is a single console hint, never
    // an error. The default 'voidstar' ships bundled (public/samples/speech,
    // registered at Strudel boot), so it plays offline with no samples() line.
    const name = String(hornsConfig.sound || '').trim();
    if (name) {
      if (strudel.listSounds().some((s) => s.name === name)) {
        strudel.previewSound(name, 'sample');
      } else if (!hornsSoundHinted) {
        hornsSoundHinted = true;
        console.info(`[qualia] horns 🤘: sound "${name}" isn't registered (yet — the bundled samples register once the Strudel panel has booted) — load it (e.g. await samples('shabda/speech:${name}'), or bundle it with scripts/fetch-shabda-speech.mjs) or point qualia.horns.config({sound:…}) at any registered sound`);
      }
    }
    try { window.dispatchEvent(new CustomEvent('qualia:horns', { detail: { count: hornsDetector.count() } })); } catch {}
  }
  pose.onHands((hands, t, handedness) => {
    if (!hornsOn) return;
    // Paused = the gesture trigger sleeps too (qualia.horns.fire() still
    // works by hand). Reset so a horn held through the pause still needs a
    // full fresh hold after resume.
    if (core.isPaused()) { hornsDetector.reset(); return; }
    // Body gate: no tracked person → no hands count (clutter in an empty
    // room is the classic phantom). Fed as an empty result so a hold in
    // progress decays through the normal miss-grace path.
    const bodyOk = !hornsConfig.needsBody || (core.field?.pose?.people?.length ?? 0) > 0;
    if (hornsDetector.update(bodyOk ? hands : null, t, handedness).fired) hornsFire(hands);
  });
  // Hand-model arming — the single choke point ORing its two consumers:
  // the horns 🤘 toggle and any active quale declaring `wantsHands` (e.g.
  // null_portal, which steers its corners with real fingertips). The worker
  // remembers the wanted state across camera restarts; switching away from
  // a wantsHands quale releases the model unless horns still holds it.
  let activeFxIdForHands = null;
  function refreshHandsEnabled() {
    const mod = activeFxIdForHands ? mesh.get(activeFxIdForHands) : null;
    pose.setHandsEnabled(hornsOn || !!(mod && mod.wantsHands)
      || !!overlay.getOption('hands') || !!hatRt?.wantsHands());
  }
  function refreshHornsBtn() { btnHorns?.classList.toggle('active', hornsOn); }
  function setHornsOn(on) {
    hornsOn = !!on;
    refreshHandsEnabled();
    refreshHornsBtn();
    settings.save();
  }
  btnHorns?.addEventListener('click', () => {
    setHornsOn(!hornsOn);
    // api-echo (training mode): the 🤘 toggle teaches its code call too.
    echo.log(`qualia.horns.enabled(${hornsOn})`);
  });
  refreshHandsEnabled(); // hornsOn restored from settings above
  refreshHornsBtn();

  // Horns 🤘 trigger gates on the pose card — sensitivity, hold, body gate.
  // Same path as qualia.horns.config({...}); syncHornsCard repaints after a
  // code-side change.
  const hornsSensRow = document.querySelector('[data-qp="horns-sens"]');
  const hornsHoldRow = document.querySelector('[data-qp="horns-hold"]');
  const hornsBodyBtn = document.getElementById('btn-horns-body');
  function syncHornsCard() {
    const paint = (row, v, txt) => {
      if (!row) return;
      row.querySelector('input[type=range]').value = String(v);
      row.querySelector('.qp-val').textContent = txt;
    };
    paint(hornsSensRow, hornsConfig.sensitivity, `${Math.round(hornsConfig.sensitivity * 100)}%`);
    paint(hornsHoldRow, hornsConfig.holdMs, `${Math.round(hornsConfig.holdMs)}ms`);
    if (hornsBodyBtn) {
      const on = hornsConfig.needsBody !== false;
      hornsBodyBtn.classList.toggle('active', on);
      hornsBodyBtn.textContent = on ? 'on' : 'off';
    }
  }
  for (const [row, key] of [[hornsSensRow, 'sensitivity'], [hornsHoldRow, 'holdMs']]) {
    const input = row?.querySelector('input[type=range]');
    if (!input) continue;
    const set = (v) => {
      patchHornsConfig({ [key]: v });
      syncHornsCard();
      settings.save();
      echoCfg('qualia.horns.config', key, hornsConfig[key]);
    };
    input.addEventListener('input', () => set(parseFloat(input.value)));
    row.addEventListener('dblclick', () => set(HORNS_DEFAULTS[key]));
  }
  // ── Hat tracking (hat.js / hat-runtime.js) ─────────────────────────────
  // Follows the performer's hat by colour on the SHOWN picture (#video — the
  // composite on a duo set), published as core.field.pose.hat. pick → next
  // tap on the stage or the camera preview sets the colour. The tip of the
  // hat rides the hand tracker (armed only while the tip gesture is on).
  hatRt = createHatRuntime({
    frame: pose.frame,
    getVideo: () => videoEl,
    isPaused: () => core.isPaused(),
    onChange: (what) => { if (what === 'color') settings.save(); syncHatCard(); },
  });
  hatRt.configure({ ...HAT_DEFAULTS, ...(stored.hat && typeof stored.hat === 'object' ? stored.hat : {}) });
  overlay.setOption('hatGlow', hatRt.getConfig().glow);
  pose.onHands((hands, t) => hatRt.onHands(hands, t));
  hatRt.onTip(({ action }) => {
    if (action === 'next') qualeStep(+1);
    else if (action === 'prev') qualeStep(-1);
  });
  const hatStatusEl = document.getElementById('hat-status');
  const hatPickBtn = document.getElementById('btn-hat-pick');
  const hatOnBtn = document.getElementById('btn-hat-on');
  const hatTolRow = document.querySelector('[data-qp="hat-tol"]');
  const hatTipBtn = document.getElementById('btn-hat-tip');
  const hatTipSel = document.getElementById('hat-tip-action');
  const hatGlowBtn = document.getElementById('btn-hat-glow');
  let hatPicking = false;
  const paintToggle = (btn, on) => { if (btn) { btn.classList.toggle('active', !!on); btn.textContent = on ? 'on' : 'off'; } };
  function syncHatCard() {
    const c = hatRt.getConfig();
    paintToggle(hatOnBtn, c.on);
    paintToggle(hatTipBtn, c.tip);
    paintToggle(hatGlowBtn, c.glow);
    hatPickBtn?.classList.toggle('active', hatPicking);
    if (hatPickBtn) hatPickBtn.textContent = hatPicking ? 'tap hat' : 'pick';
    if (hatTipSel) hatTipSel.value = c.tipAction;
    if (hatTolRow) {
      hatTolRow.querySelector('input[type=range]').value = String(c.tol);
      hatTolRow.querySelector('.qp-val').textContent = `${Math.round(c.tol * 100)}%`;
    }
    paintHatStatus();
  }
  function paintHatStatus() {
    if (!hatStatusEl) return;
    const c = hatRt.getConfig(), h = pose.frame.hat;
    hatStatusEl.textContent = hatPicking ? 'tap it' : !c.on ? 'off' : !c.color ? 'pick it'
      : h?.seen ? `on · ${Math.round(h.size * 100)}` : 'lost';
  }
  setInterval(() => { if (poseCard && poseCard.style.display !== 'none' && !poseCard.classList.contains('collapsed')) paintHatStatus(); }, 300);
  function setHatCfg(patch, echoKey) {
    hatRt.configure(patch);
    if ('glow' in patch) overlay.setOption('hatGlow', hatRt.getConfig().glow);
    refreshHandsEnabled();
    syncHatCard();
    settings.save();
    if (echoKey) echoCfg('qualia.hat.config', echoKey, hatRt.getConfig()[echoKey]);
  }
  // A tap while picking: on the camera preview (when it isn't the full
  // stage) map through the preview box, else through the stage rect — both
  // share lmToCanvas's mirror + rotation, so canvasToLm inverts either.
  function hatPickAt(clientX, clientY) {
    let r = null;
    const vr = videoEl?.getBoundingClientRect?.();
    const full = videoEl?.classList.contains('size-full');
    if (vr && !full && clientX >= vr.left && clientX <= vr.right && clientY >= vr.top && clientY <= vr.bottom) {
      r = { left: vr.left, top: vr.top, width: vr.width, height: vr.height };
    } else r = getStageRect();
    const [x, y] = canvasToLm(clientX - r.left, clientY - r.top, r.width, r.height);
    if (x < 0 || x > 1 || y < 0 || y > 1) return false;
    hatRt.pick(x, y);
    echo.log(`qualia.hat.pick(${x.toFixed(2)}, ${y.toFixed(2)})`);
    refreshHandsEnabled();
    return true;
  }
  function setHatPicking(on) {
    hatPicking = !!on;
    document.body.classList.toggle('hat-picking', hatPicking);
    syncHatCard();
  }
  window.addEventListener('pointerdown', (e) => {
    if (!hatPicking) return;
    if (e.target?.closest?.('#btn-hat-pick')) return;   // the button handles itself
    if (e.target?.closest?.('.qp-card, #topbar, .qp-tabs, button, select, input')) return;
    e.preventDefault(); e.stopPropagation();
    hatPickAt(e.clientX, e.clientY);
    setHatPicking(false);
  }, true);
  hatPickBtn?.addEventListener('click', () => setHatPicking(!hatPicking));
  hatOnBtn?.addEventListener('click', () => setHatCfg({ on: !hatRt.getConfig().on }, 'on'));
  hatTipBtn?.addEventListener('click', () => setHatCfg({ tip: !hatRt.getConfig().tip }, 'tip'));
  hatGlowBtn?.addEventListener('click', () => setHatCfg({ glow: !hatRt.getConfig().glow }, 'glow'));
  hatTipSel?.addEventListener('change', () => setHatCfg({ tipAction: hatTipSel.value }, 'tipAction'));
  {
    const input = hatTolRow?.querySelector('input[type=range]');
    input?.addEventListener('input', () => setHatCfg({ tol: parseFloat(input.value) }, 'tol'));
    hatTolRow?.addEventListener('dblclick', () => setHatCfg({ tol: HAT_DEFAULTS.tol }, 'tol'));
  }
  syncHatCard();
  refreshHandsEnabled();

  hornsBodyBtn?.addEventListener('click', () => {
    patchHornsConfig({ needsBody: hornsConfig.needsBody === false });
    syncHornsCard();
    settings.save();
    echoCfg('qualia.horns.config', 'needsBody', hornsConfig.needsBody);
  });
  syncHornsCard();

  function wireLogoSlider(qpId, key, fmt = (v) => v.toFixed(2)) {
    const row = document.querySelector(`[data-qp="${qpId}"]`);
    if (!row) return;
    const input = row.querySelector('input[type=range]');
    const val   = row.querySelector('.qp-val');
    const paint = () => {
      const v = logoMark.getConfig()[key];
      input.value = String(v);
      val.textContent = fmt(v);
    };
    paint();
    logoCardSyncFns.push(paint);
    input.addEventListener('input', () => {
      const v = parseFloat(input.value);
      logoMark.setConfig({ [key]: v });
      val.textContent = fmt(v);
      settings.save();
      echoCfg('qualia.logoConfig', key, v);
    });
  }
  function wireLogoSelect(selId, key) {
    const sel = document.getElementById(selId);
    if (!sel) return;
    const paint = () => { sel.value = logoMark.getConfig()[key]; };
    paint();
    logoCardSyncFns.push(paint);
    sel.addEventListener('change', () => {
      logoMark.setConfig({ [key]: sel.value });
      settings.save();
      echoCfg('qualia.logoConfig', key, logoMark.getConfig()[key]);
    });
  }
  function wireLogoToggle(id, key) {
    const btn = document.getElementById(id);
    if (!btn) return;
    const paint = () => {
      const on = logoMark.getConfig()[key] === true;
      btn.classList.toggle('active', on);
      btn.textContent = on ? 'on' : 'off';
    };
    paint();
    logoCardSyncFns.push(paint);
    btn.addEventListener('click', () => {
      logoMark.setConfig({ [key]: logoMark.getConfig()[key] !== true });
      paint();
      settings.save();
      echoCfg('qualia.logoConfig', key, logoMark.getConfig()[key] === true);
    });
  }
  wireLogoSelect('logo-position', 'position');
  wireLogoSelect('logo-palette',  'palette');
  wireLogoToggle('logo-drift',    'drift');
  wireLogoToggle('logo-detector', 'detector');
  wireLogoSlider('logo-drift-speed', 'driftSpeed', (v) => v.toFixed(3));
  wireLogoSlider('logo-scan-radius', 'scanRadius');
  wireLogoSlider('logo-size',        'size',       (v) => `${Math.round(v)}px`);
  wireLogoSlider('logo-center-size', 'centerSize', (v) => `${Math.round(v)}px`);
  wireLogoSlider('logo-opacity',     'opacity');
  wireLogoSlider('logo-glow',        'glow');
  wireLogoSlider('logo-reactivity',  'reactivity');
  wireLogoSlider('logo-spectrum',    'spectrum');
  wireLogoSlider('logo-flow',        'flow');
  // Center-mode walk scope — rides the cam walk vs stays screen-pinned.
  {
    const btn = document.getElementById('logo-scope-walk');
    if (btn) {
      const paint = () => {
        const walks = logoMark.getConfig().walk !== false;
        btn.classList.toggle('active', walks);
        btn.textContent = walks ? 'walks' : 'pinned';
      };
      paint();
      logoCardSyncFns.push(paint);
      btn.addEventListener('click', () => {
        logoMark.setConfig({ walk: logoMark.getConfig().walk === false });
        paint();
        settings.save();
        echoCfg('qualia.logoConfig', 'walk', logoMark.getConfig().walk !== false);
      });
    }
  }
  // Auto-hide while the voidstar_logo quale is up.
  {
    const btn = document.getElementById('logo-hide-on-quale');
    if (btn) {
      const paint = () => {
        const on = logoMark.getConfig().hideOnLogoQuale !== false;
        btn.classList.toggle('active', on);
        btn.textContent = on ? 'on' : 'off';
      };
      paint();
      logoCardSyncFns.push(paint);
      btn.addEventListener('click', () => {
        logoMark.setConfig({ hideOnLogoQuale: logoMark.getConfig().hideOnLogoQuale === false });
        syncLogoSuppression();
        paint();
        settings.save();
        echoCfg('qualia.logoConfig', 'hideOnLogoQuale', logoMark.getConfig().hideOnLogoQuale !== false);
      });
    }
  }
  // Caption — the billing/title line under the mark.
  {
    const input = document.getElementById('logo-caption');
    if (input) {
      const paint = () => { input.value = logoMark.getConfig().caption; };
      paint();
      logoCardSyncFns.push(paint);
      input.addEventListener('input', () => {
        logoMark.setConfig({ caption: input.value });
        settings.save();
        echoCfg('qualia.logoConfig', 'caption', input.value);
      });
    }
  }
  // Custom logo image — URL field + local-file upload. An uploaded file is
  // downscaled and stored as a data: URL inside the config (so it persists
  // with settings and travels in qualems); the URL field then shows a
  // placeholder rather than the multi-KB blob.
  {
    const urlInput = document.getElementById('logo-image-url');
    if (urlInput) {
      const paint = () => {
        const v = logoMark.getConfig().image;
        const uploaded = v.startsWith('data:');
        urlInput.value = uploaded ? '' : v;
        urlInput.placeholder = uploaded
          ? 'uploaded image — type a URL or blank + enter to clear'
          : 'https://… (blank = void*)';
      };
      paint();
      logoCardSyncFns.push(paint);
      urlInput.addEventListener('change', () => {
        logoMark.setConfig({ image: urlInput.value.trim() });
        logoCardSyncFns.forEach(fn => fn());
        settings.save();
        echoCfg('qualia.logoConfig', 'image', urlInput.value.trim());
      });
    }
    const fileBtn = document.getElementById('logo-image-upload');
    const fileInput = document.getElementById('logo-image-file');
    fileBtn?.addEventListener('click', () => fileInput?.click());
    fileInput?.addEventListener('change', () => {
      const f = fileInput.files?.[0];
      fileInput.value = '';
      if (!f) return;
      const img = new Image();
      const objUrl = URL.createObjectURL(f);
      img.onload = () => {
        URL.revokeObjectURL(objUrl);
        // Downscale before storing — keeps the settings blob small and is
        // all the resolution the sphere face can use anyway.
        const maxW = 1024, maxH = 512;
        const sc = Math.min(maxW / img.naturalWidth, maxH / img.naturalHeight, 1);
        const c = document.createElement('canvas');
        c.width  = Math.max(1, Math.round(img.naturalWidth * sc));
        c.height = Math.max(1, Math.round(img.naturalHeight * sc));
        c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
        logoMark.setConfig({ image: c.toDataURL('image/png') });
        logoCardSyncFns.forEach(fn => fn());
        settings.save();
      };
      img.onerror = () => { URL.revokeObjectURL(objUrl); console.warn('[qualia] logo mark: could not read image file'); };
      img.src = objUrl;
    });
  }
  document.getElementById('btn-logo-reset')?.addEventListener('click', (ev) => {
    ev.stopPropagation();
    logoMark.setConfig({ ...LOGO_MARK_DEFAULTS });
    syncLogoSuppression();
    logoCardSyncFns.forEach(fn => fn());
    settings.save();
  });
  if (logoCard && typeof stored.logoCollapsed === 'boolean') {
    logoCard.classList.toggle('collapsed', stored.logoCollapsed);
  }

  // ── Chron card wiring ────────────────────────────────────────────────────
  // Every control writes through chron.setConfig (which deep-merges + clamps)
  // and persists via the settings store. The chron instance itself is created
  // up top, next to the overlay, so the settings serializer can read it.
  if (chronCard && typeof stored.chronCollapsed === 'boolean') {
    chronCard.classList.toggle('collapsed', stored.chronCollapsed);
  }
  function chronPatch(patch) { chron.setConfig(patch); settings.save(); }
  function wireChronToggle(btnId, isOn, patchFor) {
    const btn = document.getElementById(btnId);
    if (!btn) return;
    const paint = () => {
      const on = isOn(chron.getConfig());
      btn.classList.toggle('active', on);
      btn.textContent = on ? 'on' : 'off';
    };
    paint();
    btn.addEventListener('click', () => {
      chronPatch(patchFor(!isOn(chron.getConfig())));
      paint();
    });
  }
  wireChronToggle('chron-enabled',   c => c.enabled,          on => ({ enabled: on }));
  wireChronToggle('chron-hud-toggle', c => c.hud,             on => ({ hud: on }));
  wireChronToggle('chron-rec-reset', c => c.recReset,         on => ({ recReset: on }));
  wireChronToggle('chron-redshift',  c => c.horizon.redshift, on => ({ horizon: { redshift: on } }));
  function wireChronSelect(selId, get, patchFor) {
    const sel = document.getElementById(selId);
    if (!sel) return;
    sel.value = get(chron.getConfig());
    sel.addEventListener('change', () => chronPatch(patchFor(sel.value)));
  }
  wireChronSelect('chron-format',       c => c.format,          v => ({ format: v }));
  wireChronSelect('chron-pulse-format', c => c.zen.pulseFormat, v => ({ zen: { pulseFormat: v } }));
  wireChronSelect('chron-position',     c => c.zen.position,    v => ({ zen: { position: v } }));
  function wireChronRange(qpId, get, patchFor, fmt) {
    const row = document.querySelector(`[data-qp="${qpId}"]`);
    if (!row) return;
    const input = row.querySelector('input[type=range]');
    const val   = row.querySelector('.qp-val');
    const initial = get(chron.getConfig());
    input.value = String(initial);
    val.textContent = fmt(initial);
    input.addEventListener('input', () => {
      const v = parseFloat(input.value);
      chronPatch(patchFor(v));
      val.textContent = fmt(v);
    });
  }
  wireChronRange('chron-pulse-every',  c => c.zen.pulseEvery,    v => ({ zen: { pulseEvery: v } }),
                 v => v > 0 ? `${Math.round(v)}m` : 'off');
  wireChronRange('chron-pulse-length', c => c.zen.pulseDuration, v => ({ zen: { pulseDuration: v } }),
                 v => `${v}s`);
  wireChronRange('chron-horizon',      c => c.horizon.at,        v => ({ horizon: { at: v } }),
                 v => v > 0 ? `${Math.round(v)}m` : 'off');
  wireChronRange('chron-warn-at',      c => c.horizon.warnAt,    v => ({ horizon: { warnAt: v } }),
                 v => `${Math.round(v * 100)}%`);
  // QR interject controls — cadence + dwell + target, plus a manual fire.
  wireChronRange('chron-qr-every',  c => c.qr.every,    v => ({ qr: { every: v } }),
                 v => v > 0 ? `${Math.round(v)}m` : 'off');
  wireChronRange('chron-qr-length', c => c.qr.duration, v => ({ qr: { duration: v } }),
                 v => `${v}s`);
  wireChronSelect('chron-qr-target', c => c.qr.target, v => ({ qr: { target: v } }));
  document.getElementById('chron-qr-now')?.addEventListener('click', () => {
    if (qrInterject.isVisible()) qrInterject.hide();
    else qrInterject.show(chron.getConfig().qr);
  });
  document.getElementById('btn-chron-reset')?.addEventListener('click', (ev) => {
    // Header button — stop the click reaching the qp-head collapse toggle.
    ev.stopPropagation();
    chron.reset();
    // The progressive auto-cycle ramp reads τ live, so rezeroing the clock
    // restarts the "set" — refresh the cycle tooltip/countdown to match.
    refreshCycleBtn();
  });
  // Tapping the τ readout opens the chron card — same accordion semantics
  // the tab bar enforces on touch/narrow viewports.
  chronHudEl?.addEventListener('click', () => {
    if (!chronCard) return;
    chronCard.classList.remove('collapsed');
    if (ACCORDION_MQ.matches) {
      document.querySelectorAll('#panel-stack > .qp-card').forEach(c => {
        if (c.id !== 'chron-card') c.classList.add('collapsed');
      });
    }
    settings.save();
  });

  // ── Pause / Zen ───────────────────────────────────────────────────────────
  // Pause also silences the audio sources so the spacebar gesture matches the
  // live-performance expectation ("tap brake on everything"). Strudel + the
  // sequencer get a transport stop+restart; the vocoder mutes instead of
  // tearing down the mic stream (re-opening the mic prompts the OS indicator
  // and rebuilds the audio graph — too heavy for a single keypress).
  // _pauseAudioState remembers which sources were active pre-pause so they
  // don't surprise-start on resume.
  let _pauseAudioState = null;
  function setPaused(on) {
    core.setPaused(on);
    if (on && !_pauseAudioState) {
      _pauseAudioState = {
        strudel:      !!strudel?.isPlaying?.(),
        seq:          !!sequencer?.isPlaying?.(),
        looper:       !!looper?.isPlaying?.(),
        vocoderMuted: !!vocoder?.isMuted?.(),
      };
      try { if (_pauseAudioState.strudel) strudel.stopPlayback?.(); } catch (e) { console.warn('[qualia] pause strudel stop failed:', e); }
      try { if (_pauseAudioState.seq)     sequencer.stop?.();       } catch (e) { console.warn('[qualia] pause seq stop failed:', e); }
      try { if (_pauseAudioState.looper)  looper.stop?.();          } catch (e) { console.warn('[qualia] pause looper stop failed:', e); }
      // Everything else the rig makes — the live instrument monitor, the freeze
      // stack, an in-flight take or count-in — is braked at the rig master, so
      // pause silences the rig panel as a whole rather than just its loops.
      // Mute/level state and the freeze stack survive, intact, for the resume.
      try { looper.setRigPaused?.(true); } catch (e) { console.warn('[qualia] pause rig failed:', e); }
      try { if (vocoder?.isActive?.())    vocoder.setMuted?.(true); } catch (e) { console.warn('[qualia] pause vocoder mute failed:', e); }
      // The modem fires one-shot tone sequences — there's no transport to
      // resume, so pause just gates new sound and cuts anything mid-flight.
      try { modem.setPaused?.(true); } catch (e) { console.warn('[qualia] pause modem failed:', e); }
      // The file player HAS a transport — setPaused remembers whether it was
      // playing and resumes it on unpause, so the track rides the page pause.
      try { filePlayer.setPaused?.(true); } catch (e) { console.warn('[qualia] pause file player failed:', e); }
    } else if (!on && _pauseAudioState) {
      const s = _pauseAudioState;
      _pauseAudioState = null;
      // Strudel + sequencer have a sync bridge — starting either may
      // implicitly start the other when sync is armed. play() / stop()
      // early-return when already in the target state, so the explicit
      // double-call is safe and idempotent. The looper re-locks its loops to
      // the next cycle boundary on play(), staying in time with Strudel.
      try { if (s.strudel) strudel.play?.(); } catch (e) { console.warn('[qualia] resume strudel failed:', e); }
      try { if (s.seq)     sequencer.play?.(); } catch (e) { console.warn('[qualia] resume seq failed:', e); }
      try { if (s.looper)  looper.play?.(); } catch (e) { console.warn('[qualia] resume looper failed:', e); }
      try { looper.setRigPaused?.(false); } catch (e) { console.warn('[qualia] resume rig failed:', e); }
      try { vocoder?.setMuted?.(s.vocoderMuted); } catch (e) { console.warn('[qualia] resume vocoder unmute failed:', e); }
      try { modem.setPaused?.(false); } catch (e) { console.warn('[qualia] resume modem failed:', e); }
      try { filePlayer.setPaused?.(false); } catch (e) { console.warn('[qualia] resume file player failed:', e); }
    }
    btnPause.classList.toggle('active', on);
    btnPause.textContent = on ? 'paused' : 'pause';
    settings.save();
  }
  btnPause.addEventListener('click', () => {
    setPaused(!core.isPaused());
    echo.log(`qualia.pause(${core.isPaused()})`);
  });

  function setZen(on) {
    core.setZen(on);
    topbarEl.classList.toggle('zen', on);
    zenHandle.classList.toggle('visible', on);
    document.getElementById('hints').style.opacity = on ? '0' : '';
    document.getElementById('panel-stack').style.opacity = on ? '0' : '';
    // Slide the mobile bottom tab bar off-screen too — without this, zen
    // mode left the tab strip pinned over the viz on phones. CSS `.zen`
    // on #panel-tabs handles the transition.
    const tabs = document.getElementById('panel-tabs');
    if (tabs) tabs.classList.toggle('zen', on);
    // The api-echo strip is chrome too — hide it with the rest.
    document.getElementById('api-echo')?.classList.toggle('zen', on);
    document.getElementById('qualia-print')?.classList.toggle('zen', on);
    settings.save();
  }
  btnZen.addEventListener('click', () => {
    setZen(!core.isZen());
    echo.log(`qualia.zen(${core.isZen()})`);
  });
  zenHandle.addEventListener('click', () => setZen(false));

  // Blackout — a stage "screen off": black the viewport and suspend the fx
  // render to free the GPU, while the whole audio engine (rig, looper,
  // sequencer, Strudel, vox) and the pad/MIDI keep running. Unlike pause
  // (Space), which brakes the audio transports too, this is purely visual — for
  // dialing in the rig and walking away with the screen dark. Transient by
  // design (not persisted): a reload should never come back to a black screen.
  // NB the browser can't power down the panel backlight; to actually cut the
  // backlight, sleep the display at the OS level (see docs/doio-… keymap notes).
  function setBlackout(on) {
    core.setRenderSuspended(on);
    blackoutOverlay?.classList.toggle('hidden', !on);
    btnBlackout?.classList.toggle('active', on);
    btnBlackout?.setAttribute('aria-pressed', String(on));
    if (on) {
      // Replay the wake-hint fade each time we go dark, then settle to full black.
      const hint = blackoutOverlay?.querySelector('.blackout-hint');
      if (hint) { hint.style.animation = 'none'; void hint.offsetWidth; hint.style.animation = ''; }
    }
  }
  btnBlackout?.addEventListener('click', () => {
    setBlackout(!core.isRenderSuspended());
    echo.log(`qualia.blackout(${core.isRenderSuspended()})`);
  });
  // Tap the black overlay to wake the screen back up.
  blackoutOverlay?.addEventListener('click', () => setBlackout(false));

  // Browser fullscreen — hides chrome (URL bar, tabs) via the Fullscreen API.
  // Independent of zen mode (which only hides our in-page topbar/HUD), so the
  // two can compose: zen + fullscreen = no chrome anywhere.
  function isFullscreen() {
    return !!(document.fullscreenElement || document.webkitFullscreenElement);
  }
  function setFullscreen(on) {
    if (on && !isFullscreen()) {
      const el = document.documentElement;
      (el.requestFullscreen || el.webkitRequestFullscreen)?.call(el)?.catch?.(() => {});
    } else if (!on && isFullscreen()) {
      (document.exitFullscreen || document.webkitExitFullscreen)?.call(document)?.catch?.(() => {});
    }
  }
  function refreshFullscreenBtn() {
    btnFullscreen.classList.toggle('active', isFullscreen());
  }
  btnFullscreen.addEventListener('click', () => {
    const next = !isFullscreen();
    setFullscreen(next);
    echo.log(`qualia.fullscreen(${next})`);
  });
  document.addEventListener('fullscreenchange', refreshFullscreenBtn);
  document.addEventListener('webkitfullscreenchange', refreshFullscreenBtn);

  // ── Screen recorder ──────────────────────────────────────────────────────
  // The recorder always captures from a composite canvas we build here:
  // every frame, fx canvas + overlay canvas → record canvas. captureStream
  // from that canvas feeds MediaRecorder. Audio rides on the recordable
  // mix bus (mic + strudel + sequencer + vocoder), so the saved file
  // mirrors exactly what the user is seeing AND hearing inside the
  // viewport — no browser chrome, no topbar, no HUD panels. No
  // screen-share picker, no transient-activation conflict with
  // showSaveFilePicker. See recorder.js for the codec / sink details.
  //
  // The composite frame loop only runs while recording is live; the
  // recorder's onCaptureStart / onCaptureEnd hooks gate it so we don't
  // pay the per-frame drawImage cost when the recorder is idle.
  //
  // Recording is INDEPENDENT of strudel / sequencer / vocoder / mic. The
  // button only opens or closes the recorder — engines play and stop as
  // the user drives them; whatever's audible at the moment a chunk is
  // captured is what lands in the file.
  //
  // Mobile save flow: after stop() the recorder fires onReadyToSave with
  // a `save()` closure. We surface a "tap to save" button inside the
  // rec-toast — that explicit user gesture is the portable way to fire a
  // download on mobile, where async stop() loses its gesture context.
  const recToast        = document.getElementById('rec-toast');
  const recToastText    = document.getElementById('rec-toast-text');
  const recToastActions = document.getElementById('rec-toast-actions');
  const recToastSave    = document.getElementById('rec-toast-save');
  const recToastDismiss = document.getElementById('rec-toast-dismiss');
  let pendingSave = null;
  let pendingFilename = '';

  // Composite canvas. Off-screen — the recorder is the only consumer,
  // so we keep this DOM-attached but visually-hidden in case some
  // browser refuses captureStream from a fully-detached canvas. Size is
  // LOCKED at recording start: the fx canvas resizes whenever the user
  // toggles fullscreen / rotates / orientation-changes, but the H.264
  // hardware encoder backing MediaRecorder doesn't survive a mid-stream
  // resolution change (the file ends up truncated or unplayable on
  // Chrome/Windows). Locking the composite means fullscreen toggles
  // mid-take squish/stretch the visual content into the locked frame —
  // accepted as a far better failure mode than a broken file. To
  // record at fullscreen size, the user enters fullscreen BEFORE
  // clicking rec.
  const recordCompositeCanvas = document.createElement('canvas');
  recordCompositeCanvas.id = 'qualia-record-composite';
  recordCompositeCanvas.style.cssText =
    'position:fixed;left:-99999px;top:0;width:1px;height:1px;' +
    'pointer-events:none;opacity:0;';
  document.body.appendChild(recordCompositeCanvas);
  const recordCompositeCtx = recordCompositeCanvas.getContext('2d');
  let recordCompositeFrameOff = null;
  // Once recording begins, recordCompositeUpdate stops resizing the
  // canvas so the encoder sees stable dimensions for the entire take.
  let recordCompositeLocked = false;

  // Layout frozen at recording start (or recomputed each idle frame while not
  // recording). In split mode the composite spans BOTH panels — the fx stage
  // in fxRect and the live camera in camRect — so the saved file shows exactly
  // the split the user is watching. Off → a single full-frame fxRect.
  let recordCompositeLayout = null;

  function computeRecordLayout(fx) {
    // fx.width/height is the fx stage backing buffer (already half-sized in
    // split mode). The camera panel is sized at the same device-pixel density
    // from the split ratio, so the composite is a faithful full-viewport frame.
    const swapped = isSwappedSplit(splitMode);
    if (isVerticalSplit(splitMode)) {
      const r = Math.min(SPLIT_MAX, Math.max(SPLIT_MIN, splitRatio));
      const camW = Math.max(1, Math.round(fx.width * (1 - r) / r));
      // Swapped → camera on the left, fx on the right.
      return {
        W: fx.width + camW, H: fx.height,
        fxRect:  { x: swapped ? camW : 0, y: 0, w: fx.width, h: fx.height },
        camRect: { x: swapped ? 0 : fx.width, y: 0, w: camW, h: fx.height },
      };
    }
    if (isHorizontalSplit(splitMode)) {
      const r = Math.min(SPLIT_MAX, Math.max(SPLIT_MIN, splitRatio));
      const camH = Math.max(1, Math.round(fx.height * (1 - r) / r));
      // Swapped → camera on top, fx below.
      return {
        W: fx.width, H: fx.height + camH,
        fxRect:  { x: 0, y: swapped ? camH : 0, w: fx.width, h: fx.height },
        camRect: { x: 0, y: swapped ? 0 : fx.height, w: fx.width, h: camH },
      };
    }
    return {
      W: fx.width, H: fx.height,
      fxRect:  { x: 0, y: 0, w: fx.width, h: fx.height },
      camRect: null,
    };
  }

  // Draw a source canvas into a target sub-rect, letterboxed to preserve its
  // aspect. In the common case (source aspect == rect aspect) it fills exactly.
  function drawLayerFitted(src, rect) {
    if (!src || src.width <= 0 || src.height <= 0) return;
    let { x, y, w, h } = rect;
    const sAsp = src.width / src.height;
    const dAsp = w / h;
    if (Math.abs(sAsp - dAsp) > 0.001) {
      if (sAsp > dAsp) { const nh = Math.round(w / sAsp); y += Math.round((h - nh) / 2); h = nh; }
      else             { const nw = Math.round(h * sAsp); x += Math.round((w - nw) / 2); w = nw; }
    }
    try { recordCompositeCtx.drawImage(src, x, y, w, h); } catch {}
  }

  // Draw the live camera into a sub-rect, cover-fitted with the same mirror +
  // rotation the preview shows (matches applyPreviewTransform's scale→rotate
  // order), clipped to the rect.
  function drawCameraIntoRect(rect) {
    const v = videoEl;
    if (!v || v.videoWidth <= 0 || v.videoHeight <= 0) return;
    const { x, y, w, h } = rect;
    const vw = v.videoWidth, vh = v.videoHeight;
    const rot = getRotation();
    const rotated = rot === 90 || rot === 270;
    const ew = rotated ? vh : vw, eh = rotated ? vw : vh;
    const scale = Math.max(w / ew, h / eh); // cover
    const ctx = recordCompositeCtx;
    ctx.save();
    ctx.beginPath(); ctx.rect(x, y, w, h); ctx.clip();
    ctx.translate(x + w / 2, y + h / 2);
    if (getMirror()) ctx.scale(-1, 1);
    if (rot !== 0) ctx.rotate((rot * Math.PI) / 180);
    try { ctx.drawImage(v, -vw * scale / 2, -vh * scale / 2, vw * scale, vh * scale); } catch {}
    ctx.restore();
  }

  function recordCompositeUpdate() {
    const fx = core.getCanvas?.();
    if (!fx || !recordCompositeCtx) return;
    // While not recording, track the live layout (and size the canvas to it)
    // so the first captured frame is already correct. Once locked, reuse the
    // frozen layout so a mid-take fullscreen/split change can't resize the
    // encoder's input (it'd truncate the file).
    if (!recordCompositeLocked) {
      recordCompositeLayout = computeRecordLayout(fx);
      const { W, H } = recordCompositeLayout;
      if (recordCompositeCanvas.width !== W || recordCompositeCanvas.height !== H) {
        recordCompositeCanvas.width  = W;
        recordCompositeCanvas.height = H;
      }
    }
    const layout = recordCompositeLayout || computeRecordLayout(fx);
    const W = recordCompositeCanvas.width;
    const H = recordCompositeCanvas.height;
    // Black base so any letterbox bars are opaque black, not undefined colour.
    recordCompositeCtx.fillStyle = '#000';
    recordCompositeCtx.fillRect(0, 0, W, H);
    // Cam walk — mirror the live CSS transform (pan / rotate / zoom about the
    // fx panel centre) around the scene layers, clipped to the fx rect so a
    // walked frame can't spill into the camera half in split mode. The live
    // view applies the same matrix via CSS, so recordings match — including
    // the per-layer scope toggles (glitch post / pose ride the walk or stay
    // pinned, exactly as on screen).
    const walkT = camWalk.getTransform();
    const walkScope = walkT ? camWalk.getConfig() : null;
    const beginWalk = () => {
      const r = layout.fxRect;
      const cx = r.x + r.w / 2, cy = r.y + r.h / 2;
      recordCompositeCtx.save();
      recordCompositeCtx.beginPath();
      recordCompositeCtx.rect(r.x, r.y, r.w, r.h);
      recordCompositeCtx.clip();
      recordCompositeCtx.translate(cx + walkT.x * r.w, cy + walkT.y * r.h);
      recordCompositeCtx.rotate(walkT.rot);
      recordCompositeCtx.scale(walkT.scale, walkT.scale);
      recordCompositeCtx.translate(-cx, -cy);
    };
    const endWalk = () => recordCompositeCtx.restore();
    // fx + transition (always walked when the walk is on).
    // preserveDrawingBuffer on the WebGL contexts lets us drawImage from a
    // webgl2/three canvas mid-frame.
    if (walkT) beginWalk();
    drawLayerFitted(fx, layout.fxRect);
    // Scene-transition freeze-frame (when one is running) — drawn over the new
    // fx at its current opacity, matching the live viz→transition→overlay
    // z-order, so dissolves/wipes appear in the recording too.
    const transCanvas = core.getTransitionCanvas?.();
    if (transCanvas) {
      recordCompositeCtx.save();
      recordCompositeCtx.globalAlpha = core.getTransitionAlpha?.() ?? 1;
      drawLayerFitted(transCanvas, layout.fxRect);
      recordCompositeCtx.restore();
    }
    if (walkT) endWalk();
    // Glitch-post canvas, then pose canvas — same paint order as the live
    // DOM stack, each inside or outside the walk matrix per its scope.
    if (overlay.isPostActive?.()) {
      const walked = walkT && walkScope.post;
      if (walked) beginWalk();
      drawLayerFitted(overlay.postCanvas, layout.fxRect);
      if (walked) endWalk();
    }
    {
      const walked = walkT && walkScope.pose;
      if (walked) beginWalk();
      drawLayerFitted(overlay.canvas, layout.fxRect);
      if (walked) endWalk();
    }
    // Detector-HUD overlay (the logo-mark scanner) — screen-pinned above
    // the pose overlay, under the mark itself, matching the live z-order.
    // Transparent canvas → plain source-over draw.
    {
      const hud = logoMark.getHudCanvas?.();
      if (hud && hud.width > 0) drawLayerFitted(hud, layout.fxRect);
    }
    // Logo mark — topmost scene layer, mirrored with the same 'screen'
    // composite its CSS blend uses so recordings match the live view. Its
    // stage-relative CSS rect maps into the fx rect's device pixels; the
    // large centered mode rides the walk matrix like the live layer does.
    {
      const logoRect = logoMark.getStageRelRect();
      const logoCanvas = logoMark.getCanvas();
      if (logoRect && logoCanvas) {
        const stage = getStageRect();
        const fxr = layout.fxRect;
        const sx = fxr.w / Math.max(1, stage.width);
        const sy = fxr.h / Math.max(1, stage.height);
        const walked = walkT && logoMark.walksWithCam();
        if (walked) beginWalk();
        recordCompositeCtx.save();
        recordCompositeCtx.globalCompositeOperation = 'screen';
        try {
          recordCompositeCtx.drawImage(logoCanvas,
            fxr.x + logoRect.x * sx, fxr.y + logoRect.y * sy,
            logoRect.w * sx, logoRect.h * sy);
        } catch {}
        recordCompositeCtx.restore();
        if (walked) endWalk();
      }
    }
    // Camera panel (split mode only).
    if (layout.camRect) drawCameraIntoRect(layout.camRect);
    // Set-level fade (fade.js): the live view fades via the #stage-fade DOM
    // scrim, which a canvas composite can't see — mirror the same level here
    // over the WHOLE frame (camera half included) so recordings fade too.
    const fadeA = fader.visualLevel();
    if (fadeA > 0.001) {
      recordCompositeCtx.globalAlpha = Math.min(1, fadeA);
      recordCompositeCtx.fillStyle = '#000';
      recordCompositeCtx.fillRect(0, 0, W, H);
      recordCompositeCtx.globalAlpha = 1;
    }
  }
  // The composite loop now has TWO consumers — the recorder and the output
  // window — so it's reference-counted: the per-frame drawImage cost only
  // runs while at least one of them is active, and one releasing doesn't
  // starve the other. Only the RECORDER locks dimensions (the encoder needs
  // stable input); the output window tracks the live layout.
  let recordCompositeRefs = 0;
  function acquireComposite() {
    recordCompositeRefs++;
    if (recordCompositeRefs === 1) {
      recordCompositeUpdate();
      // Subscribe to the rAF loop. core.onFrame fires AFTER fx render AND
      // after the existing overlay frame listener, because listeners run
      // in insertion order and overlay was registered earlier in setup. By
      // the time our callback runs, both fx and overlay are painted into
      // their respective canvases for the current frame.
      recordCompositeFrameOff = core.onFrame(recordCompositeUpdate);
    }
  }
  function releaseComposite() {
    recordCompositeRefs = Math.max(0, recordCompositeRefs - 1);
    if (recordCompositeRefs === 0 && recordCompositeFrameOff) {
      recordCompositeFrameOff();
      recordCompositeFrameOff = null;
    }
  }
  function recordCompositeBegin() {
    // Paint one frame at the current layout so the canvas has content for
    // captureStream's first sample AND the dimensions/layout are stamped
    // before we lock them.
    recordCompositeLocked = false;
    recordCompositeUpdate();
    // Lock dimensions + layout for the duration of the recording. Fullscreen
    // / split toggles during a take still happen (we don't disable those
    // buttons), but the recorded canvas stays the same size so the encoder
    // doesn't choke; the source is letterboxed into the frozen rects instead.
    recordCompositeLocked = true;
    acquireComposite();
  }
  function recordCompositeEnd() {
    releaseComposite();
    recordCompositeLocked = false;
  }

  // ── Output window (projector / OBS feed) ──────────────────────────────────
  // A chrome-free popup mirroring the recorder's clean composite (fx +
  // overlay + cam-walk + transitions, no HUD) via canvas.captureStream — the
  // VJ "media-server output" pattern: the projector/OBS captures the popup
  // while the laptop screen keeps the topbar and panels. Compositor-fed video,
  // so the popup costs one captureStream track, not a second render.
  let outputWin = null, outputStream = null, outputWatch = null, outputHoldsRef = false;
  const btnOutput = document.getElementById('btn-output');
  function closeOutputWindow() {
    if (outputWatch) { clearInterval(outputWatch); outputWatch = null; }
    try { outputStream?.getTracks().forEach(t => t.stop()); } catch {}
    outputStream = null;
    try { if (outputWin && !outputWin.closed) outputWin.close(); } catch {}
    outputWin = null;
    if (outputHoldsRef) { outputHoldsRef = false; releaseComposite(); }
    btnOutput?.classList.remove('active');
  }
  function toggleOutputWindow() {
    if (outputWin && !outputWin.closed) { closeOutputWindow(); return; }
    // window.open must run synchronously in the tap gesture or it's blocked.
    const w = window.open('', 'qualia-output', 'popup=yes,width=960,height=540');
    if (!w) { console.warn('[qualia] output window blocked by the browser'); return; }
    outputWin = w;
    acquireComposite();
    outputHoldsRef = true;
    try {
      outputStream = recordCompositeCanvas.captureStream(30);
      w.document.write(
        '<!doctype html><title>qualia output</title>' +
        '<style>html,body{margin:0;height:100%;background:#000;overflow:hidden;cursor:none}' +
        'video{width:100%;height:100%;object-fit:contain;display:block}</style>' +
        '<video autoplay muted playsinline></video>');
      w.document.close();
      const v = w.document.querySelector('video');
      v.srcObject = outputStream;
      // Double-click the output for fullscreen on the projector.
      v.addEventListener('dblclick', () => {
        try { w.document.fullscreenElement ? w.document.exitFullscreen() : v.requestFullscreen(); } catch {}
      });
    } catch (e) {
      console.warn('[qualia] output window failed:', e);
      closeOutputWindow();
      return;
    }
    btnOutput?.classList.add('active');
    // Keep the pipeline alive when THIS window is occluded: fullscreening the
    // popup over the main window (same display) makes Chrome mark this page
    // hidden and halt its rAF — freezing the fx render and the stream. The
    // popup is visible by definition, so its rAF drives core.pump() whenever
    // we're hidden (also covers minimized / other-tab). No-ops while this
    // window is visible, so there's never double-driving.
    const drive = () => {
      if (!outputWin || outputWin.closed) return;
      try {
        if (document.hidden) {
          core.pump();
          // Hidden pages can also throttle automatic canvas capture — push a
          // frame into the stream explicitly after each pumped composite.
          outputStream?.getVideoTracks?.()[0]?.requestFrame?.();
        }
      } catch {}
      try { outputWin.requestAnimationFrame(drive); } catch {}
    };
    try { outputWin.requestAnimationFrame(drive); } catch {}
    // No close event crosses windows reliably — poll, and fold the tent when
    // the popup goes away (or this page unloads).
    outputWatch = setInterval(() => { if (!outputWin || outputWin.closed) closeOutputWindow(); }, 1000);
  }
  btnOutput?.addEventListener('click', toggleOutputWindow);
  window.addEventListener('pagehide', () => { try { closeOutputWindow(); } catch {} });

  function refreshRecToastBackend(recording, backend, sink) {
    if (!recording) return '';
    const capLabel  = backend === 'composite' ? 'qfx'
                    : backend === 'tab'       ? 'full tab'
                    : backend === 'tab-ext'   ? 'full tab · ext'
                    : 'unknown';
    const sinkLabel = sink === 'fsa'    ? 'saving to chosen file'
                    : sink === 'opfs'   ? 'streaming to device storage'
                    : sink === 'memory' ? 'buffered in RAM'
                    : '';
    return `${capLabel} · ${sinkLabel}`;
  }

  // Capture mode (viewport composite "qfx" vs full-tab "tab"). The caret
  // trigger (btn-record-mode) opens the qfx/tab menu via the generic .qg-group
  // popover wiring; the menu items below set the mode. refreshRecordModeBtn
  // keeps the active menu item, the trigger tooltip, and the rec button
  // tooltip in sync with captureMode.
  // ── OBS capture mode ─────────────────────────────────────────────────────
  // In 'obs' mode the rec button stops being a recorder and becomes a remote:
  // it drives OBS Studio, which captures the app's own OS window (or the
  // display it's fullscreened on). That's the only route that records qualia
  // in its entirety — topbar, panels, strudel REPL, QR interjects, theme —
  // because the in-page composite is fx+overlay by construction and tab
  // capture wears Chrome's "Sharing this tab" banner.
  //
  // Nothing here touches the composite canvas, the MediaRecorder, or the
  // save/OPFS plumbing; OBS owns the file. The only state we keep is enough
  // to drive the button label + timer off OBS's own RecordStateChanged.
  //
  // 'stream' mode is the same remote pointed at OBS's stream output: the rec
  // button calls StartStream / StopStream and mirrors StreamStateChanged. The
  // destination (service, key) is whatever OBS → Settings → Stream says.
  let obsCfg = loadObsConfig();
  let obsRecStartedAt = 0;   // when the live OBS output (record OR stream) started
  // The OBS-driven modes: the rec button is a remote for one of OBS's outputs.
  function isObsMode(m = captureMode) { return m === 'obs' || m === 'stream'; }
  // Is the output the current mode drives live, per a state snapshot?
  function obsOutputLive(s) {
    return captureMode === 'stream' ? !!s?.streaming
         : captureMode === 'obs'    ? !!s?.recording
         : false;
  }
  const obsClient = createObsClient({
    onState: (s) => {
      refreshObsDialog(s);
      if (!isObsMode()) return;
      const live = obsOutputLive(s);
      if (live && !obsRecStartedAt) {
        obsRecStartedAt = performance.now();
        // In this mode the pill counts from OBS's own Record/StreamStateChanged,
        // so that's what τ gets anchored to.
        chronResetForTake(obsRecStartedAt);
      }
      if (!live) obsRecStartedAt = 0;
      refreshObsRecUi(s);
    },
  });

  // True while the OBS output the current mode drives is live (OBS recording
  // in 'obs' mode, OBS streaming in 'stream' mode).
  function obsRecording() { return obsOutputLive(obsClient.getState()); }

  // Idle rec-button label. In stream mode the button says what it'll do.
  function recBtnIdleText() { return captureMode === 'stream' ? 'stream' : 'rec'; }

  function refreshObsRecUi(s) {
    const live = obsOutputLive(s);
    if (btnRecord) {
      btnRecord.classList.toggle('active-audio', live);
      if (!live) {
        btnRecord.textContent = recBtnIdleText();
        btnRecord.title = recBtnTitle();
      }
    }
    if (btnRecordMode) btnRecordMode.disabled = live;
    if (live) {
      showRecToastActive('obs', 'obs');
    } else if (captureMode === 'stream') {
      // No file to point at — just drop the live pill (and only that; see the
      // note on the last branch below).
      if (recToast?.classList.contains('rec-active')) hideRecToast();
    } else if (s.outputPath) {
      // OBS wrote the file itself — there's nothing for us to save, so this is
      // purely "here's where it went".
      const name = String(s.outputPath).split(/[\\/]/).pop() || s.outputPath;
      showRecToastReady(name, true, null);
    } else if (recToast?.classList.contains('rec-active')) {
      // Only clear the live-recording pill. A blanket hide here would wipe an
      // error toast we'd just put up: a failed connect emits its state change
      // (not recording) and then the socket's `close` emits another, both
      // arriving after the catch block has shown the reason.
      hideRecToast();
    }
  }

  // Connect (if needed), apply the configured scene/resolution, and start.
  // Kept separate from the button handler so a failure can report the real
  // reason instead of a generic recording error.
  async function obsStartRecording() { return obsStartOutput('record'); }
  async function obsStartStreaming() { return obsStartOutput('stream'); }
  // The record and stream starts share every showtime step (scene switch,
  // capture restart); only the final request differs.
  async function obsStartOutput(kind) {
    const isLive = kind === 'stream' ? () => obsClient.isStreaming() : () => obsClient.isRecording();
    if (!obsClient.isConnected()) {
      await obsClient.connect(obsCfg);
      await obsClient.syncOutputState();
      obsClient.refreshScenes();
    }
    if (isLive()) return;   // OBS was already rolling
    if (obsCfg.scene) { try { await obsClient.setScene(obsCfg.scene); } catch (e) { console.warn('[obs] scene switch failed:', e); } }
    // Restart the scene's captures. This runs AFTER the scene switch on
    // purpose: a source only captures while it's active, so restarting one
    // that's about to be activated would just be re-arming the wrong thing.
    // It's the one showtime action that touches OBS's sources, and it is not
    // a walk-back of the rule below — see restartCaptures() in obs.js for why
    // a per-source restart is nothing like a video-pipeline reset.
    if (obsCfg.restartCapture !== false) await obsRestartCaptures({ atShowtime: true });
    // Nothing that RECONFIGURES OBS runs here. The canvas-size match used to,
    // and SetVideoSettings crashed OBS outright (obs_reset_video from a pooled
    // request thread — obsproject/obs-studio#10946). Showtime is for StartRecord
    // and nothing else; canvas setup lives behind a button in the obs… dialog.
    if (kind === 'stream') await obsClient.startStream();
    else await obsClient.startRecord();
  }

  // Press "Restart Capture" on the scene's capture sources. Shared by the rec
  // button (atShowtime) and the dialog's manual button, so both report the same
  // thing the same way.
  //
  // Never throws: this is a best-effort nudge in front of a take, and a take
  // that starts with a black first second still beats one that never starts
  // because a source restart 404'd.
  let obsRestartNote = '';
  async function obsRestartCaptures({ atShowtime = false } = {}) {
    const t0 = performance.now();
    // The restart + settle is a visible pause between the press and the red
    // button, so say what's happening. The active pill overwrites this the
    // moment OBS reports RecordStateChanged.
    if (atShowtime) showRecToastError('restarting obs captures…', 6000);
    try {
      const r = await obsClient.restartCaptures({
        scene: obsCfg.scene,
        // Only worth waiting out when we're about to hit record — a manual
        // press from the dialog wants its answer back immediately.
        settleMs: atShowtime ? obsCfg.restartSettleMs : 0,
      });
      const ms = Math.round(performance.now() - t0);
      console.log('[obs] restarted captures in', `${ms}ms`, r);
      if (!r.results.length) {
        obsRestartNote = `no capture sources in “${r.scene || '?'}”`;
      } else {
        obsRestartNote = `${r.restarted}/${r.results.length} restarted`
          + (r.failed ? ` · ${r.failed} failed` : '')
          + ` · ${ms}ms`;
      }
      for (const f of r.results.filter(x => x.error)) console.warn('[obs] restart failed:', f.name, f.error);
      return r;
    } catch (e) {
      obsRestartNote = `failed: ${e?.message || e}`;
      console.warn('[obs] capture restart failed:', e);
      return null;
    } finally {
      refreshObsRestartRow();
    }
  }
  async function obsStopRecording() {
    if (!obsClient.isConnected()) return;
    await obsClient.stopRecord();
  }
  async function obsStopStreaming() {
    if (!obsClient.isConnected()) return;
    await obsClient.stopStream();
  }

  // ── OBS settings dialog ──────────────────────────────────────────────────
  const obsDlg        = document.getElementById('obs-cfg');
  const obsDlgBackdrop= document.getElementById('obs-cfg-backdrop');
  const obsDlgClose   = document.getElementById('obs-cfg-close');
  const obsDlgUrl     = document.getElementById('obs-cfg-url');
  const obsDlgPass    = document.getElementById('obs-cfg-pass');
  const obsDlgScene   = document.getElementById('obs-cfg-scene');
  const obsDlgMatch   = document.getElementById('obs-cfg-match');
  const obsDlgCanvas  = document.getElementById('obs-cfg-canvas');
  const obsDlgFit     = document.getElementById('obs-cfg-fit');
  const obsDlgRestart = document.getElementById('obs-cfg-restart');
  const obsDlgRestartNow = document.getElementById('obs-cfg-restart-now');
  const obsDlgRestartSt  = document.getElementById('obs-cfg-restart-status');
  const obsDlgConnect = document.getElementById('obs-cfg-connect');
  const obsDlgDisc    = document.getElementById('obs-cfg-disconnect');
  const obsDlgStatus  = document.getElementById('obs-cfg-status');
  const obsDlgDot     = document.getElementById('obs-cfg-dot');
  const obsDlgFix     = document.getElementById('obs-cfg-fix');
  const obsDlgNote    = document.getElementById('obs-cfg-note');
  const btnRecObsSetup = document.getElementById('btn-rec-obs-setup');

  // Address diagnosis, read from whatever is in the field right now (not from
  // the saved config) so a bad address is answered before a connect is spent on
  // it. See obsUrlProblem() in obs.js for the two browser rules being reported.
  //
  // `quiet` is the keystroke path: half-typed input is nearly always "broken"
  // (`ws://1` on the way to `ws://127.0.0.1`), and raising a red block on every
  // keystroke would be nagging rather than helping. So while typing we only
  // ever CLEAR — the reward for fixing the address is immediate, and a new
  // complaint waits for commit (blur/enter), open, or connect.
  let obsUrlNoteMsg = '';   // deduped against the status line — see refreshObsDialog
  function refreshObsUrlNote({ quiet = false } = {}) {
    if (!obsDlgNote && !obsDlgFix) return null;
    const raw = (obsDlgUrl?.value ?? obsCfg.url ?? '').trim();
    const p = obsUrlProblem(raw);
    const showing = obsDlgNote ? obsDlgNote.style.display !== 'none'
                  : obsDlgFix.style.display !== 'none';
    if (p && quiet && !showing) return p;   // don't interrupt mid-type
    obsUrlNoteMsg = p?.message || '';
    if (obsDlgNote) {
      obsDlgNote.style.display = p ? '' : 'none';
      obsDlgNote.dataset.tone = p && !p.blocking ? 'warn' : 'error';
      if (p) obsDlgNote.textContent = `${p.message}. ${p.detail}`;
    }
    if (obsDlgFix) {
      obsDlgFix.style.display = p?.fix ? '' : 'none';
      if (p?.fix) {
        obsDlgFix.textContent = p.fix.label;
        obsDlgFix.dataset.url = p.fix.url;
        obsDlgFix.title = `Set the address to ${p.fix.url}`;
      }
    }
    return p;
  }

  function refreshObsDialog(s) {
    if (!obsDlg) return;
    const st = s || obsClient.getState();
    if (obsDlgDot) {
      obsDlgDot.dataset.state = st.connected ? 'on' : st.connecting ? 'busy' : st.error ? 'error' : 'off';
      obsDlgDot.title = st.connected ? `connected${st.obsVersion ? ` · obs-websocket ${st.obsVersion}` : ''}`
                      : st.connecting ? 'connecting…' : (st.error || 'not connected');
    }
    if (obsDlgStatus) {
      // The address note spells the same failure out at length right below, so
      // don't print it twice in a dialog this small.
      const err = st.error && st.error === obsUrlNoteMsg ? '' : st.error;
      obsDlgStatus.textContent = st.connecting ? 'connecting…'
        : st.connected ? (st.streaming && st.recording ? 'connected · recording + streaming'
                          : st.streaming ? 'connected · streaming'
                          : st.recording ? 'connected · recording' : 'connected')
        : err || '';
    }
    // Repopulate the scene picker, preserving the stored choice even when it
    // isn't in the list yet (not connected, or the scene was renamed).
    if (obsDlgScene && obsDlg.style.display !== 'none') {
      const want = obsCfg.scene;
      const names = st.scenes || [];
      const signature = `|${names.join('|')}|${want}`;
      if (obsDlgScene.dataset.sig !== signature) {
        obsDlgScene.dataset.sig = signature;
        obsDlgScene.innerHTML = '';
        const none = document.createElement('option');
        none.value = ''; none.textContent = '(leave alone)';
        obsDlgScene.appendChild(none);
        const all = names.includes(want) || !want ? names : [want, ...names];
        for (const n of all) {
          const o = document.createElement('option');
          o.value = n; o.textContent = n;
          obsDlgScene.appendChild(o);
        }
        obsDlgScene.value = want;
      }
    }
  }

  function refreshObsRestartRow() {
    if (obsDlgRestart) {
      const on = obsCfg.restartCapture !== false;
      obsDlgRestart.classList.toggle('active', on);
      obsDlgRestart.setAttribute('aria-pressed', on ? 'true' : 'false');
      obsDlgRestart.textContent = on ? 'auto ✓' : 'auto';
    }
    if (obsDlgRestartSt) obsDlgRestartSt.textContent = obsRestartNote;
  }

  // Canvas readout: OBS's current base size vs this display's pixel size, so
  // the mismatch (if any) is visible without pressing anything. Purely a
  // GetVideoSettings read — nothing here reconfigures OBS.
  async function refreshObsCanvas(note) {
    if (!obsDlgCanvas) return;
    const d = displayPixelSize();
    const want = `${d.width}×${d.height}`;
    if (note) { obsDlgCanvas.textContent = note; return; }
    if (!obsClient.isConnected()) {
      obsDlgCanvas.dataset.match = '';
      obsDlgCanvas.textContent = `this display ${want}`
        + (d.clamped ? ` (clamped from ${d.rawWidth}×${d.rawHeight}; OBS caps at 4096)` : '');
      _obsCanvasSize = null;
      renderObsFit();
      return;
    }
    try {
      const v = await obsClient.getVideoSettings();
      const have = `${v.baseWidth}×${v.baseHeight}`;
      const matches = v.baseWidth === d.width && v.baseHeight === d.height
                   && v.outputWidth === d.width && v.outputHeight === d.height;
      obsDlgCanvas.dataset.match = matches ? 'yes' : 'no';
      obsDlgCanvas.textContent = matches
        ? `${have} — matches this display`
        : `OBS ${have} · this display ${want}`;
      // The fit diagnosis is framed against OBS's BASE canvas — that's what
      // sources are composited into and what "Fit to screen" fits to. The
      // output size only rescales the finished frame.
      _obsCanvasSize = { width: v.baseWidth, height: v.baseHeight };
    } catch {
      obsDlgCanvas.dataset.match = '';
      obsDlgCanvas.textContent = `this display ${want}`;
      _obsCanvasSize = null;
    }
    renderObsFit();
  }

  // ── fit diagnosis ────────────────────────────────────────────────────────
  // Answers "why is there black around my capture?" from the browser side,
  // which is where the answer actually lives: macOS Screen Capture in
  // Application mode hands OBS a DISPLAY-sized frame with only this app's
  // windows in it, so a windowed app arrives pre-padded with black and Fit to
  // screen faithfully scales the padding up too. Nothing in OBS shows you that;
  // everything needed to see it is in here.
  let _obsCanvasSize = null;   // last GetVideoSettings result, or null
  function renderObsFit() {
    if (!obsDlgFit) return;
    const r = fitReport(_obsCanvasSize);
    const rows = [];
    const px = (s) => `${s.width}×${s.height}`;
    const pad = (s) => s.padEnd(8, ' ');

    rows.push([`${pad('display')}<span class="m">${px(r.display)}</span> (${aspectLabel(r.display.width, r.display.height)})`, '']);
    rows.push([`${pad('window')}<span class="m">${px(r.window)}</span> — `
      + (r.fills ? '<span class="good">fills the display</span>'
                 : `<span class="warn">covers ${Math.round(r.coverage * 100)}% of it</span>`), '']);
    if (r.canvas) {
      rows.push([`${pad('canvas')}<span class="m">${px(r.canvas)}</span> (${aspectLabel(r.canvas.width, r.canvas.height)})`, '']);
    } else {
      rows.push([`${pad('canvas')}—  (connect to read OBS's canvas)`, '']);
    }

    // The advisory half: what each capture Method would actually produce.
    if (!r.fills) {
      rows.push(['<span class="warn">→ app/display capture pads this window with black. '
        + 'Fullscreen (X) to fill, or set the source Method to Window.</span>', '']);
    }
    if (r.canvas) {
      const say = (label, f) => {
        if (!f) return null;
        if (f.barsX <= 1 && f.barsY <= 1) return `<span class="good">→ ${label}: fills the canvas exactly</span>`;
        const which = f.barsX > f.barsY
          ? `~${f.barsX}px bars left + right`
          : `~${f.barsY}px bars top + bottom`;
        return `→ ${label}: <span class="warn">${which}</span>`;
      };
      // "app" covers Application AND Display capture — both frame the display.
      const a = say('app/display capture', r.appFit);
      const w = say('window capture', r.windowFit);
      if (a) rows.push([a, '']);
      if (w && !r.fills) rows.push([w, '']);   // identical to `a` once fullscreen
    }
    obsDlgFit.innerHTML = rows.map(([html]) => `<div>${html}</div>`).join('');
  }

  // The window can be resized or fullscreened while the dialog is open —
  // recompute so the numbers track instead of going stale mid-setup.
  const obsFitWatch = () => { if (obsDlg && obsDlg.style.display !== 'none') renderObsFit(); };
  window.addEventListener('resize', obsFitWatch);
  document.addEventListener('fullscreenchange', obsFitWatch);

  function openObsDialog() {
    if (!obsDlg) return;
    obsCfg = loadObsConfig();
    if (obsDlgUrl)  obsDlgUrl.value = obsCfg.url;
    if (obsDlgPass) obsDlgPass.value = obsCfg.password;
    if (obsDlgScene) obsDlgScene.dataset.sig = '';   // force a repopulate
    obsDlg.style.display = '';
    if (obsDlgBackdrop) obsDlgBackdrop.style.display = '';
    refreshObsDialog();
    refreshObsCanvas();
    refreshObsRestartRow();
    // A blocking address problem is answered here and the connect is skipped —
    // there is nothing to learn from a socket the browser won't open, and the
    // note already says what to press.
    if (refreshObsUrlNote()?.blocking) { refreshObsDialog(); return; }
    // Connecting on open is what makes the scene picker useful, and it's the
    // cheapest place to surface "OBS isn't running" — long before showtime.
    if (!obsClient.isConnected()) {
      obsClient.connect(obsCfg)
        .then(() => { obsClient.syncOutputState(); return obsClient.refreshScenes(); })
        .then(() => { refreshObsDialog(); refreshObsCanvas(); })
        .catch(() => refreshObsDialog());
    } else {
      obsClient.refreshScenes().then(() => { refreshObsDialog(); refreshObsCanvas(); });
    }
  }
  function closeObsDialog() {
    if (obsDlg) obsDlg.style.display = 'none';
    if (obsDlgBackdrop) obsDlgBackdrop.style.display = 'none';
  }
  function persistObsCfg() {
    obsCfg = {
      ...obsCfg,
      url:  (obsDlgUrl?.value || '').trim() || loadObsConfig().url,
      password: obsDlgPass?.value || '',
      scene: obsDlgScene?.value || '',
    };
    saveObsConfig(obsCfg);
    refreshRecordModeBtn();
  }
  btnRecObsSetup?.addEventListener('click', () => { closeAllGroupsExcept(null); openObsDialog(); });
  obsDlgClose?.addEventListener('click', closeObsDialog);
  obsDlgBackdrop?.addEventListener('click', closeObsDialog);
  obsDlgUrl?.addEventListener('change', () => { persistObsCfg(); refreshObsUrlNote(); });
  obsDlgUrl?.addEventListener('input', () => refreshObsUrlNote({ quiet: true }));
  // One press to make the address one the browser will actually send. It
  // connects straight after: the whole point is that the next thing the user
  // sees is a scene list, not another error.
  obsDlgFix?.addEventListener('click', () => {
    const url = obsDlgFix.dataset.url;
    if (!url || !obsDlgUrl) return;
    obsDlgUrl.value = url;
    persistObsCfg();
    refreshObsUrlNote();
    obsDlgConnect?.click();
  });
  obsDlgPass?.addEventListener('change', persistObsCfg);
  obsDlgScene?.addEventListener('change', persistObsCfg);
  obsDlgRestart?.addEventListener('click', () => {
    obsCfg = { ...obsCfg, restartCapture: obsCfg.restartCapture === false };
    saveObsConfig(obsCfg);
    refreshObsRestartRow();
  });
  // The manual press — same code path the rec button takes, so "does this fix
  // my black screen?" can be answered before the set rather than during it.
  obsDlgRestartNow?.addEventListener('click', async () => {
    if (!obsClient.isConnected()) { obsRestartNote = 'not connected'; refreshObsRestartRow(); return; }
    obsDlgRestartNow.disabled = true;
    obsRestartNote = 'restarting…';
    refreshObsRestartRow();
    try { await obsRestartCaptures(); }
    finally { obsDlgRestartNow.disabled = false; }
  });
  // The one request in this whole module that reconfigures OBS. It lives behind
  // an explicit press, with a confirm, because it rebuilds OBS's video pipeline
  // and has been observed to crash OBS outright — see obs.js matchResolution.
  obsDlgMatch?.addEventListener('click', async () => {
    if (!obsClient.isConnected()) { refreshObsCanvas('not connected'); return; }
    const d = displayPixelSize();
    const ok = confirm(
      `Set OBS's canvas to ${d.width}×${d.height}?\n\n`
      + 'This makes OBS rebuild its entire video pipeline, which has been seen to crash OBS '
      + '(obsproject/obs-studio#10946). Setting it by hand in OBS → Settings → Video is safer.\n\n'
      + 'Only do this now, never mid-set.');
    if (!ok) return;
    obsDlgMatch.disabled = true;
    refreshObsCanvas('applying…');
    try {
      const r = await obsClient.matchResolution();
      if (r.applied) refreshObsCanvas(`set to ${r.target.width}×${r.target.height}`);
      else refreshObsCanvas(r.reason || 'no change');
      setTimeout(() => refreshObsCanvas(), 2500);
    } catch (e) {
      // A crash on the OBS side shows up here as the socket dying mid-request.
      refreshObsCanvas(`failed: ${e?.message || e}`);
    } finally {
      obsDlgMatch.disabled = false;
      refreshObsDialog();
    }
  });
  obsDlgConnect?.addEventListener('click', () => {
    persistObsCfg();
    refreshObsUrlNote();
    obsClient.disconnect();
    obsClient.connect(obsCfg)
      .then(() => { obsClient.syncOutputState(); return obsClient.refreshScenes(); })
      .then(() => { refreshObsDialog(); refreshObsCanvas(); })
      .catch(() => refreshObsDialog());
  });
  obsDlgDisc?.addEventListener('click', () => { obsClient.disconnect(); refreshObsDialog(); });
  window.addEventListener('keydown', (ev) => {
    if (ev.key === 'Escape' && obsDlg && obsDlg.style.display !== 'none') closeObsDialog();
  });

  const captureMenuItems = document.querySelectorAll('.qg-group[data-group="capture"] .qg-menuitem[data-capture]');
  // No tab capture on this browser (mobile) → the "tab" item becomes the
  // system-recorder helper. Relabel it up front; behavior swaps in the
  // click wiring below.
  if (!tabCaptureSupported) {
    const tabItem = document.querySelector('.qg-group[data-group="capture"] .qg-menuitem[data-capture="tab"]');
    if (tabItem) {
      tabItem.textContent = 'sys rec';
      tabItem.setAttribute('role', 'menuitem');   // an action, not a mode radio
      tabItem.title = 'System-recorder helper — this browser can\'t capture the tab from the page. '
        + 'Tap to go fullscreen (hides the browser chrome), then start your OS screen recorder '
        + '(Android: swipe down twice → Screen record → allow device audio + mic). '
        + 'That captures everything: fx, panels, menus, cam.';
    }
  }
  const btnRecAutoSave = document.getElementById('btn-rec-autosave');
  const btnRecAutoFs = document.getElementById('btn-rec-autofs');
  const btnRecAutoZen = document.getElementById('btn-rec-autozen');
  // Stash the authored tooltips — obs mode swaps in an "n/a here" explanation
  // for the two modifiers it doesn't use, and has to be able to put the real
  // one back when the user switches away.
  for (const b of [btnRecAutoSave, btnRecAutoZen]) if (b) b.dataset.baseTitle = b.title;
  // True once the companion chrome.tabCapture extension announces itself
  // (extras/capture-extension). Its takes have no share picker and no
  // "Sharing this tab" banner; declared here (not at the bridge below) so
  // refreshRecordModeBtn can read it on its first call without a TDZ trip.
  let capExtAvailable = false;
  // Idle rec-button tooltip, reflecting the independent one-button modifiers
  // that apply on a qfx take (auto-⛶ → fullscreen, auto-zen → HUD hidden).
  // Single source of truth so refreshRecordModeBtn + onStateChange agree.
  function recBtnTitle() {
    if (captureMode === 'stream') {
      const fs = autoFullscreenRec ? ' (fullscreen first)' : '';
      const conn = obsClient.isConnected() ? '' : ' — will connect on press';
      return `Start / stop streaming via OBS${fs} (Shift+R)${conn}`;
    }
    if (captureMode === 'obs') {
      // auto-zen is deliberately NOT offered here: the HUD is the reason to
      // use OBS at all. auto-⛶ still applies — fullscreen removes the window
      // frame from a display capture without hiding a single panel.
      const fs = autoFullscreenRec ? 'fullscreen ' : '';
      const conn = obsClient.isConnected() ? '' : ' — will connect on press';
      return `Record ${fs}via OBS (Shift+R)${conn}`;
    }
    const qfx = captureMode !== 'tab';
    const fs  = autoFullscreenRec && qfx ? 'fullscreen ' : '';
    const zen = autoZenRec && qfx ? 'zen ' : '';
    return `Record ${fs}${zen}${qfx ? 'qfx' : 'tab'} (Shift+R)`;
  }
  function refreshRecordModeBtn() {
    captureMenuItems.forEach(it =>
      it.classList.toggle('active', it.dataset.capture === captureMode));
    if (btnRecAutoFs) {
      btnRecAutoFs.classList.toggle('active', autoFullscreenRec);
      btnRecAutoFs.setAttribute('aria-checked', autoFullscreenRec ? 'true' : 'false');
      btnRecAutoFs.textContent = autoFullscreenRec ? 'auto-⛶ ✓' : 'auto-⛶';
    }
    if (btnRecAutoZen) {
      // Meaningless in obs mode — zen hides the HUD, which is the whole reason
      // to be recording through OBS. Dim it rather than let it silently
      // sabotage a take.
      const zenNA = isObsMode();
      btnRecAutoZen.classList.toggle('active', autoZenRec && !zenNA);
      btnRecAutoZen.setAttribute('aria-checked', autoZenRec && !zenNA ? 'true' : 'false');
      btnRecAutoZen.textContent = zenNA ? 'auto-zen n/a' : autoZenRec ? 'auto-zen ✓' : 'auto-zen';
      btnRecAutoZen.style.opacity = zenNA ? '0.45' : '';
      btnRecAutoZen.title = zenNA
        ? 'Not used in OBS mode — zen hides the HUD, and capturing the HUD is the point of recording through OBS.'
        : btnRecAutoZen.dataset.baseTitle || btnRecAutoZen.title;
    }
    if (btnRecAutoSave) {
      // OBS owns its own output file + path, so there is nothing for the
      // in-page save plumbing to do.
      const saveNA = isObsMode();
      btnRecAutoSave.classList.toggle('active', autoSaveRec && !saveNA);
      btnRecAutoSave.setAttribute('aria-checked', autoSaveRec && !saveNA ? 'true' : 'false');
      btnRecAutoSave.textContent = saveNA ? 'auto-save n/a' : autoSaveRec ? 'auto-save ✓' : 'auto-save';
      btnRecAutoSave.style.opacity = saveNA ? '0.45' : '';
      btnRecAutoSave.title = saveNA
        ? 'Not used in OBS mode — OBS writes the file to its own recording path.'
        : btnRecAutoSave.dataset.baseTitle || btnRecAutoSave.title;
    }
    if (btnRecordMode) {
      // The companion extension (extras/capture-extension) is the banner-free
      // route to a full-tab take — Chrome pins the "Sharing this tab" banner
      // over getDisplayMedia captures even in fullscreen, so plain tab mode
      // always shows it to the audience.
      const extHint = capExtAvailable
        ? ' Companion capture extension detected: press its shortcut (chrome://extensions/shortcuts) to toggle a banner-free full-tab take.'
        : '';
      btnRecordMode.title = captureMode === 'stream'
        ? 'Capture mode: OBS stream — the rec button starts/stops OBS Studio\'s streaming over its WebSocket, to whatever service is set in OBS → Settings → Stream. Same capture as obs mode (window/display incl. panels, REPL, QR popups). Configure the connection under "obs…".'
        : captureMode === 'obs'
        ? 'Capture mode: OBS — the rec button starts/stops OBS Studio over its WebSocket. OBS captures the whole window (or the display this is fullscreened on), so the take includes the topbar, panels, strudel REPL, QR popups and theme. Needs OBS running with its WebSocket server enabled; configure the connection under "obs…".'
        : !tabCaptureSupported
        ? 'Capture mode: qfx — composites the fx + overlay + camera. This browser has no tab capture; for a recording that includes the panels + menus, tap "sys rec" to prep the OS screen recorder.'
        : captureMode === 'tab'
        ? 'Capture mode: full tab — share-picker captures the whole tab incl. panels. NOTE: Chrome pins a "Sharing this tab" banner over the page for the whole take (fullscreen included; it is not in the saved file). Some browsers/GPUs capture the WebGL visuals as a frozen still, and the file may not open in macOS Preview. For banner-free panel-inclusive capture use the companion extension (extras/capture-extension) or OBS / ⌘⇧5. Audio comes from the in-page mix bus.' + extHint
        : 'Capture mode: qfx (recommended) — composites the fx + overlay + camera, no share dialog, opens in Preview. Does not include the HUD panels (use the capture extension / OBS / ⌘⇧5 for those).' + extHint;
    }
    if (btnRecord) {
      btnRecord.title = recBtnTitle();
      // Idle label follows the mode ('rec' vs 'stream'); never touch it mid-take,
      // where the timer owns it. (Reads the live class rather than the
      // recorder, which is declared further down — this runs before it exists.)
      if (!btnRecord.classList.contains('active-audio')) btnRecord.textContent = recBtnIdleText();
    }
  }
  refreshRecordModeBtn();
  captureMenuItems.forEach(item => {
    item.addEventListener('click', () => {
      if (recorder.isRecording()) return;   // locked during a take
      if (item.dataset.capture === 'tab' && !tabCaptureSupported) {
        // System-recorder helper: nothing to capture from the page here.
        // Prep the stage (fullscreen hides the URL bar so the OS recording
        // is clean) and point the user at the system screen recorder.
        // No zen — the whole point is recording the panels + UI.
        closeAllGroupsExcept(null);
        setFullscreen(true);
        showSysRecHint();
        return;
      }
      const want = item.dataset.capture;
      captureMode = want === 'tab' ? 'tab' : (want === 'obs' || want === 'stream') ? want : 'viewport';
      // Warm the connection on selection so "OBS isn't running" surfaces here
      // rather than on the first rec press mid-set.
      if (isObsMode() && !obsClient.isConnected()) {
        obsClient.connect(obsCfg)
          .then(() => { obsClient.syncOutputState(); return obsClient.refreshScenes(); })
          .catch((e) => console.warn('[obs]', e.message || e))
          .finally(refreshRecordModeBtn);
      }
      refreshRecordModeBtn();
      closeAllGroupsExcept(null);            // dismiss the popover after picking
      settings.save();
    });
  });
  if (btnRecAutoSave) {
    btnRecAutoSave.addEventListener('click', () => {
      if (recorder.isRecording()) return;   // locked during a take
      autoSaveRec = !autoSaveRec;
      refreshRecordModeBtn();
      settings.save();
    });
  }
  if (btnRecAutoFs) {
    btnRecAutoFs.addEventListener('click', () => {
      if (recorder.isRecording()) return;   // locked during a take
      autoFullscreenRec = !autoFullscreenRec;
      refreshRecordModeBtn();
      settings.save();
    });
  }
  if (btnRecAutoZen) {
    btnRecAutoZen.addEventListener('click', () => {
      if (recorder.isRecording()) return;   // locked during a take
      autoZenRec = !autoZenRec;
      refreshRecordModeBtn();
      settings.save();
    });
  }

  // One-button qfx capture prep + start. The two rec modifiers are independent:
  //   auto-⛶  → enter fullscreen first (await the transition + resize so the
  //             composite locks at full-screen resolution), then force a qfx +
  //             auto-save take via recOverride — the async fullscreen wait would
  //             otherwise expire the user gesture the save-picker needs.
  //   auto-zen → drop into zen (hide the in-page HUD). Synchronous (only toggles
  //             panel/topbar opacity, not the composite canvas), so no resize
  //             wait and no save-gesture concern — a zen-only take keeps the
  //             user's chosen save behavior.
  // Either, both, or (via the click handler) neither can be active. The take
  // keeps going if you Esc out of fullscreen / zen (composite size is locked).
  function nextFrame() { return new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))); }
  // Resolve once an event fires (or after a cap). Used to wait for the
  // fullscreen transition + the window resize it triggers.
  function awaitEvent(target, type, capMs) {
    return new Promise((resolve) => {
      let done = false;
      const finish = () => { if (done) return; done = true; target.removeEventListener(type, finish); resolve(); };
      target.addEventListener(type, finish);
      setTimeout(finish, capMs);
    });
  }
  async function autoRecord() {
    if (recorder.isRecording()) return;
    closeAllGroupsExcept(null);              // dismiss the popover
    if (autoFullscreenRec && !isFullscreen()) {
      setFullscreen(true);
      await awaitEvent(document, 'fullscreenchange', 800);
      // macOS animates into fullscreen (a Space) noticeably slower than
      // Windows; wait for the window resize the transition triggers so the
      // composite locks at the true full-screen size, not the windowed size.
      await awaitEvent(window, 'resize', 800);
      try { core.refreshSize?.(); } catch {}
      await nextFrame();
    }
    if (autoZenRec && !core.isZen()) setZen(true);
    // Force auto-save only on the fullscreen path (its async wait threatens the
    // save-picker gesture); a zen-only take respects the user's save setting.
    if (autoFullscreenRec) recOverride = { mode: 'viewport', autoSave: true };
    try { await recorder.start(); }
    catch (err) { console.warn('[recorder] auto-record failed:', err); }
    finally { recOverride = null; }
  }

  // "sys rec" helper hint (mobile-only path — shown after the helper item
  // enters fullscreen). Rides the rec toast in its "ready" style; the long
  // timeout gives the user time to swipe down and find the recorder tile
  // without the hint vanishing mid-hunt. Any rec-button press replaces it.
  function showSysRecHint() {
    const msg = 'fullscreen on — start the system screen recorder (swipe down twice → Screen record → device audio + mic) to capture panels + UI + cam';
    if (!recToast || !recToastText) { alert(msg); return; }
    recToast.style.display = 'flex';
    recToast.classList.remove('rec-active');
    recToast.classList.add('rec-ready');
    recToastText.textContent = msg;
    if (recToastActions) recToastActions.style.display = 'none';
    setTimeout(() => {
      // Don't clobber a real recording toast that appeared in the meantime.
      if (recToastText?.textContent === msg) hideRecToast();
    }, 15000);
  }

  function hideRecToast() {
    if (!recToast) return;
    recToast.style.display = 'none';
    recToast.classList.remove('rec-active', 'rec-ready');
    if (recToastActions) recToastActions.style.display = 'none';
  }

  // Transient error pill, reusing the "ready" styling. Used by the recorder's
  // onError and by the OBS remote, whose failures ("OBS isn't running") are
  // information rather than something to alert() over mid-set.
  function showRecToastError(msg, ms = 9000) {
    if (!recToast || !recToastText) { console.warn('[recorder]', msg); return; }
    recToast.style.display = 'flex';
    recToast.classList.remove('rec-active');
    recToast.classList.add('rec-ready');
    recToastText.textContent = msg;
    if (recToastActions) recToastActions.style.display = 'none';
    setTimeout(() => { if (recToastText.textContent === msg) hideRecToast(); }, ms);
  }

  function showRecToastActive(backend, sink) {
    // Active pill: compact timer only, bottom-center, click-through. The
    // rec button itself is the primary indicator (color + text); the
    // pill is just a backup for zen / fullscreen mode where the topbar
    // is hidden. Backend/sink detail goes in the button tooltip, not
    // here — we don't want a wide pill blocking topbar dropdowns when
    // it wraps to two lines on narrow phones.
    if (!recToast) {
      if (btnRecord) btnRecord.title = `Recording — ${refreshRecToastBackend(true, backend, sink)}`;
      return;
    }
    recToast.style.display = 'flex';
    recToast.classList.add('rec-active');
    recToast.classList.remove('rec-ready');
    if (recToastActions) recToastActions.style.display = 'none';
    if (recToastText) recToastText.textContent = '00:00';
  }

  function showRecToastReady(filename, autoSaved, save) {
    if (!recToast) {
      // No toast DOM — go straight to a confirm() so the user-gesture
      // chain stays intact and the download still fires reliably.
      if (autoSaved) {
        alert(`Saved as ${filename}`);
        return;
      }
      const wantSave = confirm(`Recording ready: ${filename}\n\nTap OK to save it now.`);
      if (wantSave && save) save().catch(err => alert(`Save failed: ${err?.message || err}`));
      return;
    }
    recToast.style.display = 'flex';
    recToast.classList.remove('rec-active');
    recToast.classList.add('rec-ready');
    if (autoSaved) {
      if (recToastText) recToastText.textContent = `saved · ${filename}`;
      if (recToastActions) recToastActions.style.display = 'none';
      setTimeout(hideRecToast, 6000);
    } else {
      if (recToastText) recToastText.textContent = `ready · tap save to download ${filename}`;
      if (recToastActions) recToastActions.style.display = 'flex';
    }
  }

  const recorder = createRecorder({
    getCanvas:           () => recordCompositeCanvas,
    getRecordableStream: () => audio.getRecordableStream?.(),
    // 'obs' never reaches the recorder (the button short-circuits to the OBS
    // remote), but the companion-extension bridge can start a take while
    // captureMode is 'obs' — fall back to the composite rather than hand the
    // recorder a mode it doesn't know.
    getCaptureMode:      () => { const m = recOverride?.mode ?? captureMode; return isObsMode(m) ? 'viewport' : m; },
    getAutoSave:         () => recOverride?.autoSave ?? autoSaveRec,
    resumeAudio:         () => audio.resumeRecordableMix?.(),
    onCaptureStart:      recordCompositeBegin,
    // Take over: drop the recordable mix bus too (audio.js rebuilds it for
    // the next take) so a recording mid-set doesn't leave an extra audio
    // context + per-source bridges running for the rest of the show.
    onCaptureEnd:        () => { recordCompositeEnd(); audio.releaseRecordableMix?.(); },
    onStateChange: ({ recording, backend, sink }) => {
      if (btnRecord) {
        btnRecord.classList.toggle('active-audio', recording);
        if (!recording) {
          btnRecord.textContent = recBtnIdleText();
          btnRecord.title = recBtnTitle();
        } else {
          btnRecord.title = `Recording ${refreshRecToastBackend(true, backend, sink)}. Shift+R or click to stop.`;
        }
      }
      // Lock the mode button while recording so the user can't flip the
      // mode mid-take (we'd have no clean way to swap capture backends
      // without restarting the MediaRecorder). It re-enables on stop.
      if (btnRecordMode) btnRecordMode.disabled = recording;
      if (recording) {
        showRecToastActive(backend, sink);
        chronResetForTake(recorder?.getStartedAt?.());
      }
      // When recording flips false, the toast either morphs to "ready"
      // (via onReadyToSave below) or stays hidden — we don't auto-hide
      // here so a pending-save indicator survives the state change.
    },
    onReadyToSave: ({ filename, autoSaved, save, failed, size }) => {
      pendingSave = save;
      pendingFilename = filename;
      // Recording failed (encoder rejected the config, sink lost the data,
      // etc.). Surface the error instead of pretending we saved nothing.
      if (failed) {
        if (recToast && recToastText) {
          recToast.style.display = 'flex';
          recToast.classList.remove('rec-active');
          recToast.classList.add('rec-ready');
          recToastText.textContent = `recording failed · ${size} bytes — check console`;
          if (recToastActions) recToastActions.style.display = 'none';
          setTimeout(hideRecToast, 8000);
        }
        return;
      }
      // Show the "saved · filename" toast. Auto-save: also fire an
      // anchor-download from the in-memory backup blob when one is
      // available. On the FSA happy path this means the user gets the
      // file twice — once at the picker-picked location, once via
      // Chrome's normal download flow — which is the cheap-and-cheerful
      // workaround for a Chrome-on-Windows FSA bug where writable.close()
      // resolves successfully but the target file silently vanishes
      // (AV intervention, OneDrive sync re-staging, SmartScreen, etc).
      // On the OPFS path autoSaved is false; the same save() call is
      // the only path to disk, so we'd fire it regardless.
      showRecToastReady(filename, true, null);
      if (save) {
        save().catch(err => {
          console.warn('[recorder] auto-save failed, falling back to manual save:', err);
          if (pendingSave) showRecToastReady(filename, false, save);
        });
      }
    },
    onError: (err) => {
      console.warn('[recorder]', err);
      if (recToast && recToastText) {
        recToast.style.display = 'flex';
        recToast.classList.remove('rec-active');
        recToast.classList.add('rec-ready');
        recToastText.textContent = `recording error: ${err?.message || err}`;
        if (recToastActions) recToastActions.style.display = 'none';
        setTimeout(hideRecToast, 8000);
      }
    },
  });

  // ── Session recording (file player) ────────────────────────────────────────
  // Two file-player toggles turn a playback into a hands-off capture:
  //   • "rec with play" — the screen recorder runs for exactly the length of
  //     the track. It starts BEFORE the first sample (below), pauses when the
  //     track pauses, and stops on the track's end — so the clip needs no
  //     start/end trimming. Forced to auto-save so no save-picker interrupts.
  //   • "+ rig stem" — alongside the full-mix video, a second recorder captures
  //     the rig ALONE (audio.getStemNode('rig') = exactly the rig's contribution
  //     to the mix), for a DAW stem that lines up with the video. It's captured
  //     as lossless PCM off the audio thread and written as WAV (offline) or MP3
  //     (via ffmpeg.wasm) per the format selector. Both recorders share one
  //     start/pause/stop timeline.
  const fpRecPlay = deckPanel?.querySelector('[data-qp="file-recplay"]');
  const fpRigStem = deckPanel?.querySelector('[data-qp="file-rigstem"]');
  const fpStemFmt = deckPanel?.querySelector('[data-qp="stem-format"]');
  const fpSyncStrudel = deckPanel?.querySelector('[data-qp="file-syncstrudel"]');
  const deckStatus = document.getElementById('deck-status');
  let recWithPlay = stored.recWithPlay === true;
  let recRigStem  = stored.recRigStem === true && recWithPlay;
  let stemFormat  = stored.stemFormat === 'mp3' ? 'mp3' : 'wav';
  // "sync strudel": pressing deck ▶ also rolls Strudel (and deck stop stops it).
  let syncStrudelWithDeck = stored.deckSyncStrudel === true;
  let _syncStrudelStarted = false;   // deck ▶ started Strudel (so only it stops it)
  let _syncTake   = false;   // a playback-synced take is in progress
  let _syncTakeObs = false;  // …and that take belongs to OBS (vs the in-page recorder)

  const stemRecorder = createStemRecorder({
    getStemNode: () => audio.getStemNode?.('rig'),
    getFormat:   () => stemFormat,
    onStatus: (msg) => { if (deckStatus) deckStatus.textContent = msg; },
    onSave:  ({ filename, wavFallback }) => {
      if (deckStatus) deckStatus.textContent = '';
      showRecToastError(wavFallback
        ? `rig stem: MP3 encoder unavailable (offline?) — saved WAV · ${filename}`
        : `rig stem saved · ${filename}`, wavFallback ? 8000 : 6000);
    },
    onError: (e) => { if (deckStatus) deckStatus.textContent = ''; showRecToastError(`rig stem: ${e?.message || e}`); },
  });

  function paintSessionRec() {
    if (fpRecPlay) {
      fpRecPlay.classList.toggle('active', recWithPlay || _syncTake);
      fpRecPlay.setAttribute('aria-pressed', recWithPlay ? 'true' : 'false');
      fpRecPlay.textContent = _syncTake ? 'recording…' : 'rec with play';
    }
    if (fpRigStem) {
      fpRigStem.classList.toggle('active', recRigStem);
      fpRigStem.setAttribute('aria-pressed', recRigStem ? 'true' : 'false');
      fpRigStem.disabled = !recWithPlay || _syncTake;
    }
    if (fpStemFmt) {
      fpStemFmt.value = stemFormat;
      // The format only matters when a stem is being captured; dim it otherwise.
      fpStemFmt.disabled = _syncTake;
      fpStemFmt.closest('.qp-file-stemfmt')?.classList.toggle('dim', !recRigStem);
    }
    if (fpSyncStrudel) {
      fpSyncStrudel.classList.toggle('active', syncStrudelWithDeck);
      fpSyncStrudel.setAttribute('aria-pressed', syncStrudelWithDeck ? 'true' : 'false');
    }
  }
  if (fpStemFmt) {
    fpStemFmt.addEventListener('change', () => {
      stemFormat = fpStemFmt.value === 'mp3' ? 'mp3' : 'wav';
      settings.save();
      paintSessionRec();
    });
  }

  // Kick off the rig-stem side-capture (independent PCM off the audio thread,
  // not part of any video backend — so it rides along in every capture mode).
  async function startRigStem() {
    // Friendly pre-check for the common miss (rig not open); any other start
    // failure surfaces through the stem recorder's onError.
    if (!audio.getStemNode?.('rig')) {
      showRecToastError('rig stem: no rig signal — open the rig capture, then record');
      return;
    }
    const base = `qualia-${new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)}`;
    await stemRecorder.start(base);
  }

  // StartRecord's request-response only means OBS accepted the command; the
  // output goes active a beat later (RecordStateChanged). Wait for that flag so
  // audio playback doesn't start ahead of the actual recording.
  async function waitForObsRecording(timeoutMs = 4000) {
    const t0 = performance.now();
    while (!obsClient.isRecording() && performance.now() - t0 < timeoutMs) {
      await new Promise(r => setTimeout(r, 60));
    }
    return obsClient.isRecording();
  }

  // Arm a playback-synced take. Returns true if playback should proceed, false
  // if it must be held back (an OBS take that never confirmed it started —
  // "rec with play" is armed precisely so the set isn't performed un-recorded).
  //
  // The take now honors the SELECTED capture mode instead of always forcing qfx:
  //   • obs      → drive OBS over its WebSocket and WAIT until it confirms it's
  //                rolling before returning, so the restart-capture settle +
  //                StartRecord round-trip finish before the first sample plays.
  //   • tab      → full-tab capture (the share-picker appears, as in manual tab
  //                takes — that's inherent to the mode the user picked).
  //   • viewport → the qfx composite, as before.
  async function beginSyncTake() {
    // Stream mode is a manual remote — deck ▶ never starts or stops a stream,
    // and it shouldn't silently fall back to an in-page take either.
    if (captureMode === 'stream') return true;
    if (recorder.isRecording()) return true;                        // manual in-page take already rolling
    if (captureMode === 'obs' && obsClient.isRecording()) return true; // manual OBS take already rolling
    _syncTake = true;
    _syncTakeObs = captureMode === 'obs';
    paintSessionRec();
    // One-button modifiers, matched to what each mode can actually use (see
    // refreshRecordModeBtn): auto-⛶ frames every mode except tab (whose async
    // share-picker can't compose with the fullscreen gesture); auto-zen hides
    // the in-page HUD, which only makes sense for a qfx take — never OBS (the
    // HUD is the reason to record through OBS) and never tab.
    closeAllGroupsExcept(null);
    if (autoFullscreenRec && captureMode !== 'tab' && !isFullscreen()) {
      setFullscreen(true);
      await awaitEvent(document, 'fullscreenchange', 800);
      await awaitEvent(window, 'resize', 800);
      try { core.refreshSize?.(); } catch {}
      await nextFrame();
    }
    if (autoZenRec && captureMode === 'viewport' && !core.isZen()) setZen(true);

    if (captureMode === 'obs') {
      // OBS owns the video take. Start it and hold playback until it confirms —
      // this is the "get confirmation before starting audio" the delay demands.
      try {
        await obsStartRecording();
      } catch (err) {
        console.warn('[qualia] session record (obs) start failed:', err);
        const fix = err?.obsProblem?.fix;
        showRecToastError((err?.message || String(err))
          + (fix ? ` — open obs… and press “${fix.label}”` : ''));
        _syncTake = false; _syncTakeObs = false;
        paintSessionRec();
        return false;
      }
      if (!(await waitForObsRecording())) {
        showRecToastError('OBS didn’t confirm it started recording — playback held');
        _syncTake = false; _syncTakeObs = false;
        paintSessionRec();
        return false;
      }
      if (recRigStem) await startRigStem();
      return true;
    }

    // In-page recorder (qfx composite or full tab). Force auto-save so no
    // save-picker races playback start (on macOS it drops out of fullscreen
    // mid-take); tab mode always streams to OPFS and ignores the flag.
    recOverride = { mode: captureMode === 'tab' ? 'tab' : 'viewport', autoSave: true };
    try {
      await recorder.start();
    } catch (err) {
      console.warn('[qualia] session record start failed:', err);
      // A dismissed tab share-picker is a deliberate cancel, not a failure.
      if (err?.name !== 'NotAllowedError' && err?.name !== 'AbortError') {
        showRecToastError(`recording failed to start — ${err?.message || err}`);
      }
      _syncTake = false; _syncTakeObs = false;
      recOverride = null;
      paintSessionRec();
      return true;   // play anyway — matches the pre-existing in-page behavior
    }
    recOverride = null;
    if (recRigStem) await startRigStem();
    return true;
  }

  function endSyncTake() {
    if (!_syncTake) return;
    _syncTake = false;
    if (_syncTakeObs) { _syncTakeObs = false; void obsStopRecording(); }
    else { try { recorder.stop(); } catch {} }
    try { stemRecorder.stop(); } catch {}
    paintSessionRec();
  }
  // An OBS take keeps rolling through a track pause (OBS has no clean pause here,
  // and the stem stays aligned with it by not pausing either); only the in-page
  // recorder trims itself to the track.
  function pauseSyncTake()  { if (_syncTake && !_syncTakeObs) { recorder.pause?.();  stemRecorder.pause();  } }
  function resumeSyncTake() { if (_syncTake && !_syncTakeObs) { recorder.resume?.(); stemRecorder.resume(); } }

  // ── "sync strudel": co-start Strudel with the deck ────────────────────────
  // Pressing deck ▶ evaluates the Strudel pattern too, so the backing track and
  // the live-coded groove start on one button. Strudel plays a loop (no linear
  // transport), so a deck PAUSE leaves it running and only a deck stop/end stops
  // it — and only if this deck press is what started it (never a Strudel the
  // user rolled by hand).
  async function startSyncStrudel() {
    if (strudel.isPlaying?.()) return;   // already rolling — leave it be
    try {
      // The editor has to be mounted for play() to evaluate anything; open the
      // panel if it's closed and give it a beat to mount before rolling.
      if (!strudel.isOpen?.()) await strudel.open?.();
      const t0 = performance.now();
      while (!strudel.getEditor?.() && performance.now() - t0 < 2500) {
        await new Promise(r => setTimeout(r, 60));
      }
      if (strudel.play?.()) _syncStrudelStarted = true;
      else showRecToastError('sync strudel: the Strudel pattern isn’t ready yet');
    } catch (e) { console.warn('[qualia] deck sync strudel play failed:', e); }
  }
  function stopSyncStrudel() {
    if (!_syncStrudelStarted) return;
    _syncStrudelStarted = false;
    try { if (strudel.isPlaying?.()) strudel.stop?.(); }
    catch (e) { console.warn('[qualia] deck sync strudel stop failed:', e); }
  }

  // The file player's play/pause button routes here (registered up in the
  // file-player block) so a take can arm the recorder before the first sample.
  async function onFilePlayClicked() {
    if (filePlayer.isPlaying()) { filePlayer.pause(); return; }
    if (!filePlayer.isReady()) return;
    // Bump the audio mode so the file (and rig) actually drive visuals +
    // recording: 'off' → 'mix' (engines only), 'mic' → 'all' (keep the mic).
    try {
      if (audioMode === 'off') await setAudioMode('mix');
      else if (audioMode === 'mic') await setAudioMode('all');
    } catch { /* play anyway */ }
    // Arm the take BEFORE playback so the recording catches the first sample —
    // and, in OBS mode, so playback waits for OBS to confirm it's rolling (the
    // restart-capture settle + StartRecord round-trip can run to a second or
    // more). If arming leaves nothing recording in a mode where that's the whole
    // point (OBS), don't play into a dead take.
    if (recWithPlay && !_syncTake && !recorder.isRecording() && !obsRecording()) {
      const armed = await beginSyncTake();
      if (!armed) return;
    }
    // Roll Strudel alongside the deck (after the take is armed, so its first
    // sound lands inside the recording).
    if (syncStrudelWithDeck) await startSyncStrudel();
    filePlayer.play();
  }

  // Transport edges drive the pause/resume/stop side of a take, and the stop
  // side of the Strudel co-start. (Both STARTs happen in onFilePlayClicked,
  // before playback, so nothing is missed.)
  filePlayer.onTransport?.((phase) => {
    if (phase === 'pause') pauseSyncTake();
    else if (phase === 'play') resumeSyncTake();
    else if (phase === 'ended' || phase === 'stop') { endSyncTake(); stopSyncStrudel(); }
  });

  fpRecPlay?.addEventListener('click', () => {
    if (_syncTake) return;                  // can't re-arm mid-take
    recWithPlay = !recWithPlay;
    if (!recWithPlay) recRigStem = false;   // stem only means anything with a take
    settings.save();
    paintSessionRec();
  });
  fpRigStem?.addEventListener('click', () => {
    if (_syncTake || !recWithPlay) return;
    recRigStem = !recRigStem;
    settings.save();
    paintSessionRec();
  });
  fpSyncStrudel?.addEventListener('click', () => {
    syncStrudelWithDeck = !syncStrudelWithDeck;
    settings.save();
    paintSessionRec();
  });
  paintSessionRec();

  if (btnRecord) {
    // Don't preemptively disable on isSupported() — Disabled buttons
    // break Chrome's tap routing (taps fall through to nearby selectable
    // text, surfacing the Google "tap to search" hint). The recorder
    // surfaces a real error on click if the composite canvas / encoder
    // path genuinely can't run on this device.
    btnRecord.addEventListener('click', async () => {
      // Diagnostics — prints unconditionally so we can confirm via the
      // Eruda console (?debug=1) that the click handler is even bound.
      console.log('[recorder] rec button clicked · isRecording=', recorder.isRecording(),
                  '· supported=', recorder.isSupported());
      // Hide any leftover post-stop toast — clicking rec again is the
      // user telling us to start fresh, not save the previous one.
      if (pendingSave) {
        try { /* discard quietly */ } catch {}
        pendingSave = null;
        pendingFilename = '';
        hideRecToast();
      }
      try {
        if (isObsMode()) {
          // OBS mode: the button is a remote, not a recorder. Errors here are
          // connection problems and the message is the useful part — show it
          // in the toast rather than an alert that interrupts a set.
          const streamMode = captureMode === 'stream';
          if (obsRecording()) {
            console.log(streamMode ? '[obs] stopping stream' : '[obs] stopping');
            await (streamMode ? obsStopStreaming() : obsStopRecording());
          } else {
            console.log(streamMode ? '[obs] starting stream…' : '[obs] starting…');
            // auto-⛶ applies (a fullscreen window makes for a clean display
            // capture) but auto-zen never does — see refreshRecordModeBtn.
            if (autoFullscreenRec && !isFullscreen()) {
              setFullscreen(true);
              await awaitEvent(document, 'fullscreenchange', 800);
              await awaitEvent(window, 'resize', 800);
              try { core.refreshSize?.(); } catch {}
            }
            await (streamMode ? obsStartStreaming() : obsStartRecording());
          }
          return;
        }
        if (recorder.isRecording()) {
          console.log('[recorder] stopping');
          recorder.stop();
        } else if ((autoFullscreenRec || autoZenRec) && captureMode !== 'tab') {
          // One-button qfx capture: apply the independent modifiers (auto-⛶ →
          // fullscreen, auto-zen → hide HUD), then record. Tab capture can't
          // compose with the async fullscreen gesture, so it falls through to a
          // normal start.
          console.log('[recorder] starting… (one-button qfx)');
          await autoRecord();
        } else {
          console.log('[recorder] starting…');
          await recorder.start();
        }
      } catch (err) {
        console.error('[recorder] click failed:', err?.name, err?.message, err);
        if (err?.name === 'NotAllowedError' || err?.name === 'AbortError') return;
        if (isObsMode()) {
          // Never alert() mid-set — a modal you have to dismiss is worse than
          // a failed take. The message already names the likely fix.
          const fix = err?.obsProblem?.fix;
          showRecToastError((err?.message || String(err))
            + (fix ? ` — open obs… and press “${fix.label}”` : ''));
          refreshRecordModeBtn();
          return;
        }
        alert(`Screen recording failed: ${err?.message || err}`);
      }
    });
    // Take timer — the button label + the compact pill, so the user can see
    // the recording is live and how long it's been running. Pill text stays
    // just "mm:ss", small enough to not obstruct anything when pinned
    // bottom-center.
    //
    // Rides core.onFps (~5Hz) — the SAME heartbeat chron.tick() runs on — so
    // the pill and the τ readout floor one elapsed value on one pass and can
    // never disagree. (On its own 1s interval, phased to page load rather
    // than to the take, this clock read a second off τ for most of a take.)
    // Idle cost is the isRecording() guard; repaints only on a changed
    // second, so the topbar doesn't churn.
    core.onFps(() => {
      // In obs mode the take belongs to OBS, so the clock runs from the
      // RecordStateChanged that told us it started.
      const obsOn = obsRecording();
      if (!recorder.isRecording() && !obsOn) return;
      const startedAt = obsOn ? (obsRecStartedAt || performance.now()) : recorder.getStartedAt();
      const sec = Math.floor((performance.now() - startedAt) / 1000);
      const mm = Math.floor(sec / 60).toString().padStart(2, '0');
      const ss = (sec % 60).toString().padStart(2, '0');
      const text = `${mm}:${ss}`;
      const label = `${captureMode === 'stream' && obsOn ? 'live' : 'rec'} ● ${text}`;
      // Diff against what's on screen (not a cached string) so onStateChange
      // resetting the label to "rec" always repaints on the next take.
      if (btnRecord.textContent === label) return;
      btnRecord.textContent = label;
      if (recToastText && recToast?.classList.contains('rec-active')) {
        recToastText.textContent = text;
      }
    });
  }

  // Save-dialog buttons. The tap inside this click handler IS the user
  // gesture that lets the download anchor fire on mobile.
  recToastSave?.addEventListener('click', async () => {
    if (!pendingSave) return;
    try {
      await pendingSave();
      if (recToastText) recToastText.textContent = `saved · ${pendingFilename}`;
      if (recToastActions) recToastActions.style.display = 'none';
      pendingSave = null;
      pendingFilename = '';
      setTimeout(hideRecToast, 4000);
    } catch (err) {
      alert(`Save failed: ${err?.message || err}`);
    }
  });
  recToastDismiss?.addEventListener('click', () => {
    pendingSave = null;
    pendingFilename = '';
    hideRecToast();
  });

  // ── Companion capture extension bridge (extras/capture-extension) ────────
  // The unpacked chrome.tabCapture extension is the only way to record the
  // full tab (HUD + panels + strudel) WITHOUT Chrome's "Sharing this tab"
  // banner — current Chrome pins that banner over the page even in
  // fullscreen, in tabs and installed-PWA windows alike, so every
  // getDisplayMedia tab take shows it to a live audience. The extension
  // mints a tabCapture stream ID (that API path only marks the tab strip)
  // and its content script posts it here; we hand it to the recorder as
  // the 'tab-ext' backend. The trigger is the extension's toolbar icon or
  // keyboard shortcut — the tabCapture API requires the extension to be
  // user-invoked, so the in-page rec button cannot start this path.
  window.addEventListener('message', (e) => {
    if (e.source !== window) return;
    const d = e.data;
    if (!d || d.source !== 'qualia-capture-ext') return;
    if (d.type === 'hello') {
      if (!capExtAvailable) {
        capExtAvailable = true;
        console.log('[recorder] companion capture extension detected — banner-free full-tab takes available');
        refreshRecordModeBtn();
      }
      return;
    }
    if (d.type === 'toggle') {
      // Extension hotkey is a pure toggle: stop a running take (whatever
      // backend started it), otherwise start a banner-free tab-ext take.
      if (recorder.isRecording()) { recorder.stop(); return; }
      if (pendingSave) { pendingSave = null; pendingFilename = ''; hideRecToast(); }
      recorder.start({ extStreamId: d.streamId }).catch(err => {
        console.error('[recorder] extension capture failed:', err?.name, err?.message, err);
        if (recToast && recToastText) {
          recToast.style.display = 'flex';
          recToast.classList.remove('rec-active');
          recToast.classList.add('rec-ready');
          recToastText.textContent = `extension capture failed: ${err?.message || err}`;
          if (recToastActions) recToastActions.style.display = 'none';
          setTimeout(hideRecToast, 8000);
        }
      });
    }
  });
  // Handshake: the content script announces at document_idle, which can fire
  // before this listener attaches — ping so it announces again. Both sides
  // tolerate either ordering.
  try { window.postMessage({ source: 'qualia-page', type: 'capture-ext-ping' }, window.location.origin); } catch {}

  // ── Reset fx params ───────────────────────────────────────────────────────
  fxResetBtn.addEventListener('click', () => {
    core.applyFxPreset('default');
    echo.log("qualia.preset('default')");
  });

  // ── Auto-phase + Auto-cycle ───────────────────────────────────────────────
  // Two independent automation tracks, each an on/off TOGGLE plus its own
  // dwell <select>. The dwell is remembered intent that persists separately
  // from the on/off state, so flipping auto off and back on resumes the same
  // period without re-picking it (the old design folded "off" into the period
  // dropdown, which forgot the dwell on every off).
  //   - phase: walks modes/presets WITHIN the active qfx (palettes, modes)
  //     per the active style (sequential / palettes / random — see phaseNext).
  //     Each QFXModule may declare `autoPhase: { steps: [...] }`. If the
  //     active quale has no autoPhase, the button reads "phase n/a" and
  //     clicks are no-ops.
  //   - cycle: swaps the active qfx itself. Sequential walks mesh order;
  //     random picks any other id. Manual switches reset the dwell via
  //     onFxChange so the new fx gets the full window.
  // Both tracks can run together — a quale phases through its modes for ~30s
  // (within-fx), then cycle picks the next quale and the new one phases.
  //
  // Settings migration. Two prior shapes coexist:
  //   v1 (older prod):   autoCycle/autoStyle (within-fx bool) +
  //                      fxAutoCycle/fxAutoStyle (cross-fx bool)
  //   v2 (recent rename): autoPhase/autoPhaseStyle (within) +
  //                      autoCycle/autoCycleStyle (cross, still bool)
  // v3 (numeric periods, 0 = off) persists autoPhaseSeconds/autoCycleSeconds.
  // v4 (on/off split) adds autoPhasePeriodSec/autoCyclePeriodSec — the dwell
  // intent that survives toggling off (the *Seconds keys stay the effective
  // value, so v3 states restore unchanged). Detect v1 via the unique
  // `fxAutoCycle` key; otherwise read v2/v3 keys with bool→default-period
  // fallback so any truthy historical state lights up at a sensible default.
  const _isV1Shape = 'fxAutoCycle' in stored;
  const _phaseStyleRaw = _isV1Shape ? stored.autoStyle    : stored.autoPhaseStyle;
  const _cycleStyleRaw = _isV1Shape ? stored.fxAutoStyle  : stored.autoCycleStyle;
  // Phase period: prefer numeric v3 key; else map historical bool → 10s.
  const _phaseSecRaw = (typeof stored.autoPhaseSeconds === 'number')
    ? stored.autoPhaseSeconds
    : ((_isV1Shape ? stored.autoCycle : stored.autoPhase) ? 10 : 0);
  // Cycle period: prefer numeric v3 key; else map historical bool → 30s.
  // Note that `stored.autoCycle` means within-fx in v1 but cross-fx in v2,
  // so the v1 gate matters here.
  const _cycleSecRaw = (typeof stored.autoCycleSeconds === 'number')
    ? stored.autoCycleSeconds
    : ((_isV1Shape ? stored.fxAutoCycle : stored.autoCycle) ? 30 : 0);

  // — Auto-phase (within-fx) —
  // Period 0 means "off"; any positive value runs a setInterval that calls
  // phaseNext() every `autoPhaseSeconds`. The press-cycles-through-states
  // design means we never need a separate startPhase/stopPhase split — the
  // setPhasePeriod helper handles every transition.
  let autoPhaseSeconds = PHASE_PERIODS.includes(_phaseSecRaw) ? _phaseSecRaw : 0;
  // Remembered dwell intent (never 0): what the toggle turns back ON to.
  let autoPhasePeriodSec = (PHASE_PERIODS.includes(stored.autoPhasePeriodSec) && stored.autoPhasePeriodSec > 0)
    ? stored.autoPhasePeriodSec
    : (autoPhaseSeconds > 0 ? autoPhaseSeconds : 10);
  // Old style values (chapters / alternate / hold) are no longer valid and
  // fall through to the default — see AUTO_PHASE_STYLES.
  let autoPhaseStyle = AUTO_PHASE_STYLES.includes(_phaseStyleRaw) ? _phaseStyleRaw : 'sequential';
  let autoPhaseBeatSync = !!stored.autoPhaseBeatSync;
  let autoPhaseStartMs = 0;
  let autoPhaseStepCount = 0;
  let autoPhaseTickT = null;

  // Cross-guard between the two auto tracks. When one fires (a cycle swaps the
  // whole quale, or a phase steps the active quale's mode/palette) the other
  // holds off briefly so the two changes never land within the same beat and
  // read as one jarring double-jump. A cycle already resets the phase clock
  // (onFxChange → syncPhaseTimer), so in practice this mostly stops a cycle
  // from firing right on the heels of a phase step; it's symmetric for safety.
  const AUTO_TRANSITION_GUARD_MS = 1000;
  let lastAutoTransitionMs = 0;
  const autoGuardActive = (now) => (now - lastAutoTransitionMs) < AUTO_TRANSITION_GUARD_MS;

  // Arm counters, bumped by setPhasePeriod/setCyclePeriod whenever a timer is
  // deliberately turned ON — the topbar toggle, the dwell picker, a hotkey, the
  // code API, a qualem recall, the tether. A pattern lane holds a one-shot
  // claim on the wheel (see the auto-yield note in code-api.js) and a bump
  // voids it, so an explicit arm always outranks a lane that hasn't fired yet:
  // recall a scene between a `.slow(32)` lane's haps and the recall stands.
  // Turning a timer OFF never bumps, so the yield can't void its own claim.
  let autoArmEpochCycle = 0;
  let autoArmEpochPhase = 0;

  phaseStyleSelect.value = autoPhaseStyle;

  function getActivePhaseSteps() {
    const mod = mesh.get(core.activeId());
    return mod?.autoPhase?.steps ?? null;
  }

  function refreshPhaseBtn() {
    const supported = !!getActivePhaseSteps();
    // The toggle face shows on/off; the dwell lives on its own <select>.
    // Period "stickiness" means toggling on while on a non-supporting quale
    // still arms the intent and resumes when cycle hits a supporting one.
    btnPhase.textContent = autoPhaseSeconds > 0 ? 'phase on' : 'phase off';
    btnPhase.classList.toggle('active', autoPhaseSeconds > 0);
    if (!supported) {
      btnPhase.title = autoPhaseSeconds > 0
        ? `phase set to ${autoPhaseSeconds}s — active quale has no phases; resumes on next supporting qfx`
        : 'active quale has no phases — toggling on arms it for the next supporting qfx';
      return;
    }
    // Beat-sync is shown on the separate ♪ phase button; the live countdown
    // moves to the tooltip.
    if (autoPhaseSeconds > 0) {
      const elapsed = (performance.now() - autoPhaseStartMs) / 1000;
      const remaining = Math.max(0, Math.ceil(autoPhaseSeconds - elapsed));
      btnPhase.title = `Auto-phase modes within active quale (L) — next in ${remaining}s${autoPhaseBeatSync ? ' · ♪ beat-sync armed' : ''}`;
    } else {
      btnPhase.title = 'Auto-phase modes within active quale (L) — off';
    }
  }

  // Distinct `palette` values across a list of phase steps, in first-seen
  // order. The colour dimension of every quale's steps is the literal
  // `palette` key (steps that omit it have no colour axis).
  function distinctPalettes(stepList) {
    const seen = new Set();
    const out = [];
    for (const s of stepList) {
      if (s && s.palette != null && !seen.has(s.palette)) {
        seen.add(s.palette);
        out.push(s.palette);
      }
    }
    return out;
  }

  // Apply a step's partial params to the active quale via core.setParam so
  // the panel UI and persistence stay in sync. Only the keys present are
  // touched — everything else the user dialed in stays.
  function applyPhaseStep(step) {
    const fxId = core.activeId();
    if (!fxId) return;
    for (const [k, v] of Object.entries(step)) core.setParam(fxId, k, v);
  }

  function phaseNext() {
    const steps = getActivePhaseSteps();
    if (!steps || !steps.length) return;
    quantizedSceneChange(() => phaseNextNow());
  }
  function phaseNextNow() {
    const steps = getActivePhaseSteps();
    if (!steps || !steps.length) return;
    lastAutoTransitionMs = performance.now();   // arm the cross-guard for auto-cycle
    runSceneTransition();                        // freeze the old look before the step lands
    const fxId = core.activeId();
    // Filter to the user's enabled steps (phase pool). `included` is never
    // empty — phaseIncludedIndices falls back to all steps when everything
    // is excluded.
    const excluded = fxId ? loadPhaseExcludedFor(fxId) : new Set();
    const incl = phaseIncludedIndices(steps, excluded).map(i => steps[i]);

    // autoPhaseStepCount is a monotonic counter that is NOT reset when the
    // active quale changes (only on explicit style change). Indexing it via
    // modulo means each quale resumes at a rolling offset rather than always
    // reopening on phase 0 — so cycling never lands on the same look twice.
    autoPhaseStepCount++;

    if (autoPhaseStyle === 'random') {
      // Random walk: jump to a random phase, then remix a random palette on
      // top (independent structure × colour). Mode-only quales (no palette
      // axis) just get the random phase.
      const structure = incl[(Math.random() * incl.length) | 0];
      const pals = distinctPalettes(incl);
      const step = pals.length
        ? { ...structure, palette: pals[(Math.random() * pals.length) | 0] }
        : structure;
      applyPhaseStep(step);
      return;
    }

    if (autoPhaseStyle === 'palettes') {
      // Hold the current mode/structure; cycle only the colour palette.
      // Falls back to sequential phase-stepping on quales with no palette
      // axis (chladni, spectrum, …) so the style is never inert.
      const pals = distinctPalettes(incl);
      if (pals.length) {
        applyPhaseStep({ palette: pals[autoPhaseStepCount % pals.length] });
        return;
      }
    }

    // sequential (and palettes fallback): walk the enabled steps in order.
    // Safe modulo so a negative autoPhaseStepCount (manual phaseShift back past
    // 0) still indexes a real step instead of incl[-1] === undefined.
    applyPhaseStep(incl[((autoPhaseStepCount % incl.length) + incl.length) % incl.length]);
  }

  // Manual phase step (controller / hotkey): sequential walk in `dir` (+1/-1)
  // through the active quale's enabled phase steps, independent of the
  // auto-phase STYLE (random/palettes only make sense for the hands-off timer).
  // Shares autoPhaseStepCount so manual and auto stepping stay on the same
  // position. Returns true when a step was accepted (it may still be deferred
  // to a cycle boundary by the quantizer) and false when the active quale has
  // nothing to step — the qphase lane's auto-yield reads that.
  function phaseShift(dir) {
    const steps = getActivePhaseSteps();
    if (!steps || !steps.length) return false;
    const fxId = core.activeId();
    const excluded = fxId ? loadPhaseExcludedFor(fxId) : new Set();
    const incl = phaseIncludedIndices(steps, excluded).map(i => steps[i]);
    if (!incl.length) return false;
    quantizedSceneChange(() => {
      lastAutoTransitionMs = performance.now();   // arm the auto-cycle cross-guard
      runSceneTransition();                        // freeze the old look before the step lands
      autoPhaseStepCount += dir;
      const idx = ((autoPhaseStepCount % incl.length) + incl.length) % incl.length;
      applyPhaseStep(incl[idx]);
    });
    return true;
  }

  function tickPhase() {
    if (autoPhaseSeconds <= 0) { refreshPhaseBtn(); return; }
    const now = performance.now();
    const elapsed = (now - autoPhaseStartMs) / 1000;
    refreshPhaseBtn();
    // Hold off if a cycle just fired — don't reset the dwell clock, just let
    // the next 250ms tick retry once the guard window clears.
    if (autoGuardActive(now)) return;
    if (autoPhaseBeatSync && audioActive()) {
      // Beat-sync mode: dwell time is a floor (cooldown), 2× dwell is the
      // silence-fallback ceiling. Between floor and ceiling, fire on a
      // beat that arrives AFTER the floor timestamp.
      if (elapsed >= autoPhaseSeconds * 2) {
        autoPhaseStartMs = now;
        phaseNext();
        return;
      }
      if (elapsed >= autoPhaseSeconds) {
        const floorMs = autoPhaseStartMs + autoPhaseSeconds * 1000;
        if (lastBeatAt > floorMs) {
          autoPhaseStartMs = now;
          phaseNext();
        }
      }
      return;
    }
    if (elapsed >= autoPhaseSeconds) {
      autoPhaseStartMs = now;
      phaseNext();
    }
  }

  // Sync the running interval with current intent + quale support. Stops
  // the timer when off or unsupported; (re)starts it otherwise. Does NOT
  // mutate autoPhaseSeconds — that's the user's preserved intent and
  // needs to survive cycling through a quale that lacks phase support so
  // the next supporting quale resumes at the chosen period. It also does
  // NOT reset autoPhaseStepCount: the counter is monotonic across quale
  // changes so each quale resumes at a rolling phase offset (see phaseNext).
  function syncPhaseTimer() {
    if (autoPhaseTickT) { clearInterval(autoPhaseTickT); autoPhaseTickT = null; }
    if (autoPhaseSeconds > 0 && getActivePhaseSteps()) {
      autoPhaseStartMs = performance.now();
      autoPhaseTickT = setInterval(tickPhase, 250);
    }
  }

  // Single source of truth for effective-period changes (0 = off). A positive
  // period also refreshes the remembered dwell intent + its picker, so every
  // caller (toggle, picker, hotkey, code API, tether) keeps them in sync.
  function setPhasePeriod(seconds) {
    autoPhaseSeconds = seconds;
    if (seconds > 0) {
      autoArmEpochPhase++;
      autoPhasePeriodSec = seconds;
      if (phaseSecsSelect) phaseSecsSelect.value = String(seconds);
    }
    syncPhaseTimer();
    btnPhase.classList.toggle('active', autoPhaseSeconds > 0);
    refreshPhaseBtn();
    settings.save();
  }
  const togglePhaseAuto = () => setPhasePeriod(autoPhaseSeconds > 0 ? 0 : autoPhasePeriodSec);

  const echoAutoPhase = () => echo.log(
    `qualia.autoPhase(${autoPhaseSeconds > 0 ? autoPhaseSeconds : false}, ${fmtVal(autoPhaseStyle)})`, 'autoPhase');
  btnPhase.addEventListener('click', () => { togglePhaseAuto(); echoAutoPhase(); });
  const phaseSecsSelect = document.getElementById('phase-secs');
  if (phaseSecsSelect) {
    phaseSecsSelect.value = String(autoPhasePeriodSec);
    phaseSecsSelect.addEventListener('change', () => {
      const sec = parseInt(phaseSecsSelect.value, 10);
      if (!PHASE_PERIODS.includes(sec) || sec <= 0) return;
      autoPhasePeriodSec = sec;
      // Live-adjust a running timer; while off, just remember the intent.
      if (autoPhaseSeconds > 0) { setPhasePeriod(sec); echoAutoPhase(); } else settings.save();
    });
  }
  phaseStyleSelect.addEventListener('change', () => {
    autoPhaseStyle = phaseStyleSelect.value;
    autoPhaseStepCount = 0;   // explicit style change starts the new style fresh
    settings.save();
    echoAutoPhase();
  });

  // — Auto-cycle (cross-fx) —
  let autoCycleSeconds = CYCLE_PERIODS.includes(_cycleSecRaw) ? _cycleSecRaw : 0;
  // Remembered dwell intent (never 0): what the toggle turns back ON to.
  let autoCyclePeriodSec = (CYCLE_PERIODS.includes(stored.autoCyclePeriodSec) && stored.autoCyclePeriodSec > 0)
    ? stored.autoCyclePeriodSec
    : (autoCycleSeconds > 0 ? autoCycleSeconds : 30);
  let autoCycleStyle = AUTO_CYCLE_STYLES.includes(_cycleStyleRaw) ? _cycleStyleRaw : 'sequential';
  let autoCycleBeatSync = !!stored.autoCycleBeatSync;
  // Progressive-ramp state. The ramp is a pure function of the CHRON clock —
  // it reads τ (elapsed session/set time) live rather than keeping its own
  // anchor, so "reset τ" restarts the ramp for free and the whole feature
  // shares one notion of "the set". The set LENGTH is the chron horizon when
  // one is set (chron already models that as the hard set-limit); otherwise it
  // falls back to this standalone length so progressive works without forcing a
  // horizon (which would also arm the horizon warnings / redshift).
  let autoCycleSetMin = CYCLE_SET_MINUTES.includes(stored.autoCycleSetMin) ? stored.autoCycleSetMin : 45;
  const cycleSetSelect = document.getElementById('cycle-set-len');

  // The set length (minutes) the progressive ramp spans: chron horizon if set,
  // else the standalone fallback. Returns { min, fromHorizon } for the tooltip.
  function progressiveSetLen() {
    const horizonMin = chron.getHorizonMin();
    return horizonMin > 0
      ? { min: horizonMin, fromHorizon: true }
      : { min: autoCycleSetMin, fromHorizon: false };
  }

  // Effective cycle dwell (s) for the current tick. sequential/random use the
  // chosen period verbatim; 'progressive' eases from the chosen period (the slow
  // start) down to PROGRESSIVE_END_SEC as τ crosses the set length, then holds.
  function progressiveDwell() {
    const startD = autoCycleSeconds;                    // chosen period = slow start
    if (startD <= PROGRESSIVE_END_SEC) return startD;   // already at/below the fast floor
    const setS = Math.max(1, progressiveSetLen().min * 60);
    const f = Math.min(1, Math.max(0, chron.getElapsedSec() / setS));
    // Ease-in (f²) so the cadence lingers slow early and accelerates into the
    // back half of the set — it "builds" rather than ramping flat.
    return startD + (PROGRESSIVE_END_SEC - startD) * (f * f);
  }
  function effectiveCycleSeconds() {
    return autoCycleStyle === 'progressive' ? progressiveDwell() : autoCycleSeconds;
  }

  // — Scene transitions —
  // One style/length pair, shared by every scene change. `runSceneTransition`
  // freezes the current frame just before the caller swaps the quale or steps
  // a phase; core.beginTransition fades it out as the new look renders. 'cut'
  // is the no-op (instant) path, preserving the original hard-swap behaviour.
  let transitionStyle = TRANSITION_STYLES.includes(stored.transitionStyle) ? stored.transitionStyle : 'dissolve';
  let transitionMs = TRANSITION_MS_OPTS.includes(stored.transitionMs) ? stored.transitionMs : 600;
  function runSceneTransition() {
    if (transitionStyle === 'cut') return;
    core.beginTransition({ style: transitionStyle, durationMs: transitionMs });
  }

  // — Cycle-quantized scene changes —
  // With quantize on and Strudel playing, every scene change (quale switch,
  // phase step — manual or auto) waits for the next cycle boundary so the
  // visual change lands ON the downbeat. Newest intent wins: a second change
  // requested while one is pending replaces it (you always get the last thing
  // you asked for, once, on the beat). Falls through to immediate when
  // Strudel isn't playing (no clock) or the boundary is absurdly far out.
  let quantizeScene = stored.quantizeScene === 'cycle' ? 'cycle' : 'off';
  let _quantTimer = null;
  function quantizedSceneChange(apply) {
    if (_quantTimer) { clearTimeout(_quantTimer); _quantTimer = null; }
    let secs = null;
    if (quantizeScene === 'cycle') {
      try { secs = strudel.getSecondsUntilNextStrudelBoundary?.(); } catch {}
    }
    if (secs == null || secs <= 0.06 || secs > 8) { apply(); return; }
    // Fire ~20 ms early so the swap (which includes async fx create) lands on
    // the beat rather than just after it.
    _quantTimer = setTimeout(() => {
      _quantTimer = null;
      try { apply(); } catch (e) { console.error('[qualia] quantized scene change failed:', e); }
    }, Math.max(0, secs * 1000 - 20));
  }
  function echoTransition() {
    echo.log(`qualia.transition(${fmtVal(transitionStyle)}, ${transitionMs})`, 'transition');
  }
  if (transStyleSelect) {
    transStyleSelect.value = transitionStyle;
    transStyleSelect.addEventListener('change', () => {
      transitionStyle = TRANSITION_STYLES.includes(transStyleSelect.value) ? transStyleSelect.value : 'dissolve';
      settings.save();
      echoTransition();
    });
  }
  if (transMsSelect) {
    transMsSelect.value = String(transitionMs);
    transMsSelect.addEventListener('change', () => {
      const v = parseInt(transMsSelect.value, 10);
      transitionMs = TRANSITION_MS_OPTS.includes(v) ? v : 600;
      settings.save();
      echoTransition();
    });
  }
  const transQuantSelect = document.getElementById('transition-quant');
  if (transQuantSelect) {
    transQuantSelect.value = quantizeScene;
    transQuantSelect.addEventListener('change', () => {
      quantizeScene = transQuantSelect.value === 'cycle' ? 'cycle' : 'off';
      settings.save();
      echo.log(`qualia.quantize(${fmtVal(quantizeScene)})`);
    });
  }
  let autoCycleStartMs = 0;
  let autoCycleTickT = null;
  cycleStyleSelect.value = autoCycleStyle;

  function refreshCycleBtn() {
    if (!btnCycle) return;
    // The toggle face shows on/off; the dwell lives on its own <select>.
    // Beat-sync lives on the separate ♪ cycle button and the live countdown
    // moves to the tooltip.
    btnCycle.textContent = autoCycleSeconds > 0 ? 'cycle on' : 'cycle off';
    btnCycle.classList.toggle('active', autoCycleSeconds > 0);
    if (autoCycleSeconds > 0) {
      const dwell = effectiveCycleSeconds();
      const elapsed = (performance.now() - autoCycleStartMs) / 1000;
      const remaining = Math.max(0, Math.ceil(dwell - elapsed));
      let prog = '';
      if (autoCycleStyle === 'progressive') {
        const set = progressiveSetLen();
        prog = ` · progressive ~${Math.round(dwell)}s→${PROGRESSIVE_END_SEC}s over ${set.min}min`
             + `${set.fromHorizon ? ' (chron horizon)' : ''} · reset τ to restart`;
      }
      btnCycle.title = `Cycle between qualia (N) — next in ${remaining}s${prog}${autoCycleBeatSync ? ' · ♪ beat-sync armed' : ''}`;
    } else {
      btnCycle.title = 'Cycle between qualia (N) — off';
    }
  }

  function cycleNext() {
    const ids = mesh.ids();
    if (ids.length < 2) return;
    const excluded = loadCycleExcluded();
    const totalN   = ids.length;
    // autoPick:false quales (null) never enter the automatic rotation —
    // a blank screen should only ever be an explicit choice.
    const inPool   = (id) => mesh.get(id)?.autoPick !== false && isInCycle(excluded, id, totalN);
    const cur = core.activeId();
    let nextId;
    if (autoCycleStyle === 'random') {
      const candidates = ids.filter(id => id !== cur && inPool(id));
      // If the user has excluded everything but the current one, just stay
      // put — no good alternative to switch to.
      nextId = candidates.length > 0
        ? candidates[Math.floor(Math.random() * candidates.length)]
        : cur;
    } else {
      // Sequential — walk from cur+1 in declaration order, skipping any
      // ids that aren't in the cycle pool. Bounded loop in case every id
      // is excluded somehow (shouldn't happen — isInCycle falls back to
      // "all in" when excluded covers everything).
      let i = (ids.indexOf(cur || ids[0]) + 1) % ids.length;
      let safety = ids.length;
      while (safety-- > 0 && !inPool(ids[i])) {
        i = (i + 1) % ids.length;
      }
      nextId = ids[i];
    }
    if (!nextId || nextId === cur) return;
    quantizedSceneChange(() => {
      lastAutoTransitionMs = performance.now();   // arm the cross-guard for auto-phase
      runSceneTransition();                        // freeze the old quale before the swap
      core.setActive(nextId).catch(err => console.error('[qualia] cycle setActive failed:', err));
    });
  }

  // Beat-sync only counts when there's an actual audio source. With audio
  // off the trigger never fires, so we fall through to time-based behavior
  // (matches the documented "audio=off → fall through to time cycle"
  // contract).
  function audioActive() { return audioMode !== 'off'; }

  function tickCycle() {
    if (autoCycleSeconds <= 0) { refreshCycleBtn(); return; }
    const now = performance.now();
    const elapsed = (now - autoCycleStartMs) / 1000;
    // Progressive style ramps this each tick; sequential/random it's constant.
    const dwell = effectiveCycleSeconds();
    refreshCycleBtn();
    // Hold off if a phase step just fired so the two don't stack into one jump.
    if (autoGuardActive(now)) return;
    if (autoCycleBeatSync && audioActive()) {
      // Beat-sync mode: dwell time is a floor (cooldown), 2× dwell is the
      // silence-fallback ceiling. Between floor and ceiling, fire on the
      // next beat that arrives AFTER the floor timestamp (not just any
      // unconsumed beat — beats during the cooldown shouldn't count).
      if (elapsed >= dwell * 2) {
        cycleNext();
        return;
      }
      if (elapsed >= dwell) {
        const floorMs = autoCycleStartMs + dwell * 1000;
        if (lastBeatAt > floorMs) cycleNext();
      }
      return;
    }
    if (elapsed >= dwell) {
      // Don't reset autoCycleStartMs here — onFxChange does it after the
      // switch lands, so the dwell clock starts when the new fx is live.
      cycleNext();
    }
  }

  // Effective-period setter (0 = off) — mirror of setPhasePeriod: a positive
  // period also refreshes the remembered dwell intent + its picker.
  function setCyclePeriod(seconds) {
    if (autoCycleTickT) { clearInterval(autoCycleTickT); autoCycleTickT = null; }
    autoCycleSeconds = seconds;
    if (seconds > 0) {
      autoArmEpochCycle++;
      autoCyclePeriodSec = seconds;
      if (cycleSecsSelect) cycleSecsSelect.value = String(seconds);
      autoCycleStartMs = performance.now();
      autoCycleTickT = setInterval(tickCycle, 250);
    }
    btnCycle.classList.toggle('active', autoCycleSeconds > 0);
    refreshCycleBtn();
    settings.save();
  }
  const toggleCycleAuto = () => setCyclePeriod(autoCycleSeconds > 0 ? 0 : autoCyclePeriodSec);

  const echoAutoCycle = () => echo.log(
    `qualia.autoCycle(${autoCycleSeconds > 0 ? autoCycleSeconds : false}, ${fmtVal(autoCycleStyle)})`, 'autoCycle');
  btnCycle.addEventListener('click', () => { toggleCycleAuto(); echoAutoCycle(); });
  const cycleSecsSelect = document.getElementById('cycle-secs');
  if (cycleSecsSelect) {
    cycleSecsSelect.value = String(autoCyclePeriodSec);
    cycleSecsSelect.addEventListener('change', () => {
      const sec = parseInt(cycleSecsSelect.value, 10);
      if (!CYCLE_PERIODS.includes(sec) || sec <= 0) return;
      autoCyclePeriodSec = sec;
      // Live-adjust a running timer; while off, just remember the intent.
      if (autoCycleSeconds > 0) { setCyclePeriod(sec); echoAutoCycle(); } else settings.save();
    });
  }
  cycleStyleSelect.addEventListener('change', () => {
    autoCycleStyle = AUTO_CYCLE_STYLES.includes(cycleStyleSelect.value) ? cycleStyleSelect.value : 'sequential';
    refreshCycleBtn();
    settings.save();
    echoAutoCycle();
  });
  if (cycleSetSelect) {
    cycleSetSelect.value = String(autoCycleSetMin);
    cycleSetSelect.addEventListener('change', () => {
      const m = parseInt(cycleSetSelect.value, 10);
      autoCycleSetMin = CYCLE_SET_MINUTES.includes(m) ? m : 45;
      refreshCycleBtn();
      settings.save();
    });
  }

  // ── Beat-sync toggles ────────────────────────────────────────────────────
  // Both cycle and phase use the same trigger source: rising edge of
  // beat.active. The user-set dwell time provides the gating — cycle dwell
  // (typically 15-45s) feels rarer than phase dwell (5-15s) naturally. We
  // tried using the hard-kick detector for cycle to get a more cinematic
  // "fires on big hits" feel, but its built-in 10s cooldown clashed with
  // short dwell times and made the cycle effectively never fire on beat.
  const btnCycleBeat = document.getElementById('btn-cycle-beat');
  const btnPhaseBeat = document.getElementById('btn-phase-beat');
  function refreshBeatSyncBtns() {
    if (btnCycleBeat) {
      btnCycleBeat.classList.toggle('active', autoCycleBeatSync);
      // Spell out the state in the label so the toggle is unambiguous —
      // colour alone is easy to miss inside the popover.
      btnCycleBeat.textContent = autoCycleBeatSync ? '♪ cycle on' : '♪ cycle off';
    }
    if (btnPhaseBeat) {
      btnPhaseBeat.classList.toggle('active', autoPhaseBeatSync);
      btnPhaseBeat.textContent = autoPhaseBeatSync ? '♪ phase on' : '♪ phase off';
    }
  }
  btnCycleBeat?.addEventListener('click', () => {
    autoCycleBeatSync = !autoCycleBeatSync;
    refreshBeatSyncBtns();
    refreshCycleBtn();
    settings.save();
  });
  btnPhaseBeat?.addEventListener('click', () => {
    autoPhaseBeatSync = !autoPhaseBeatSync;
    refreshBeatSyncBtns();
    refreshPhaseBtn();
    settings.save();
  });
  refreshBeatSyncBtns();

  // ── Pool manager (cycle + phase) ─────────────────────────────────────────
  // One modal, two tabs:
  //   • cycle pool — which quales the auto-cycle rotates through (flat list
  //     of all quales; EXCLUDED set keyed by mod.id in cycle-pool.js).
  //   • phase pool — which steps the auto-phase rotates through, scoped to
  //     the ACTIVE quale (EXCLUDED indices keyed by fx id in phase-pool.js).
  // Both filter their respective rotations above.
  const cycleMgr         = document.getElementById('cycle-mgr');
  const cycleMgrBackdrop = document.getElementById('cycle-mgr-backdrop');
  const cycleMgrList     = document.getElementById('cycle-mgr-list');
  const cycleMgrSub      = document.getElementById('cycle-mgr-sub');
  const cycleMgrAll      = document.getElementById('cycle-mgr-all');
  const cycleMgrNone     = document.getElementById('cycle-mgr-none');
  const cycleMgrClose    = document.getElementById('cycle-mgr-close');
  const cycleMgrTabCycle = document.getElementById('cycle-mgr-tab-cycle');
  const cycleMgrTabPhase = document.getElementById('cycle-mgr-tab-phase');
  const btnCycleManage   = document.getElementById('btn-cycle-manage');

  let mgrPool = 'cycle';  // 'cycle' | 'phase'

  function renderCycleRows() {
    const excluded = loadCycleExcluded();
    const curId = core.activeId();
    for (const mod of mesh.list()) {
      // autoPick:false quales are hard-excluded from the rotation, so a
      // checkbox for them would lie — don't list them.
      if (mod.autoPick === false) continue;
      const row = document.createElement('label');
      row.className = 'cycle-mgr-row' + (mod.id === curId ? ' active' : '');
      const cb = document.createElement('input');
      cb.type = 'checkbox';
      cb.checked = !excluded.has(mod.id);
      cb.addEventListener('change', () => {
        const cur = loadCycleExcluded();
        if (cb.checked) cur.delete(mod.id);
        else            cur.add(mod.id);
        saveCycleExcluded(cur);
      });
      const name = document.createElement('span');
      name.className = 'cycle-mgr-name';
      name.textContent = mod.name || mod.id;
      row.appendChild(cb);
      row.appendChild(name);
      cycleMgrList.appendChild(row);
    }
  }

  function renderPhaseRows() {
    const fxId  = core.activeId();
    const mod   = fxId ? mesh.get?.(fxId) : null;
    const steps = getActivePhaseSteps();
    if (cycleMgrSub) {
      cycleMgrSub.style.display = '';
      cycleMgrSub.textContent = steps
        ? `phases for ${mod?.name || fxId}`
        : `${mod?.name || fxId || 'active quale'} has no phases`;
    }
    if (!steps || !steps.length) return;
    const excluded = loadPhaseExcludedFor(fxId);
    steps.forEach((step, i) => {
      const row = document.createElement('label');
      row.className = 'cycle-mgr-row';
      const cb = document.createElement('input');
      cb.type = 'checkbox';
      cb.checked = !excluded.has(i);
      cb.addEventListener('change', () => {
        const cur = loadPhaseExcludedFor(fxId);
        if (cb.checked) cur.delete(i);
        else            cur.add(i);
        savePhaseExcludedFor(fxId, cur);
      });
      const name = document.createElement('span');
      name.className = 'cycle-mgr-name';
      name.textContent = `${i + 1}. ${phaseStepLabel(step)}`;
      row.appendChild(cb);
      row.appendChild(name);
      cycleMgrList.appendChild(row);
    });
  }

  function renderCycleMgrList() {
    if (!cycleMgrList) return;
    cycleMgrList.innerHTML = '';
    if (cycleMgrSub) cycleMgrSub.style.display = 'none';
    cycleMgrTabCycle?.classList.toggle('active', mgrPool === 'cycle');
    cycleMgrTabPhase?.classList.toggle('active', mgrPool === 'phase');
    if (mgrPool === 'phase') renderPhaseRows();
    else                     renderCycleRows();
  }
  function openCycleMgr() {
    renderCycleMgrList();
    cycleMgr?.classList.add('visible');
    cycleMgrBackdrop?.classList.add('visible');
    closeAllGroupsExcept(null); // collapse the auto popover behind it
  }
  function closeCycleMgr() {
    cycleMgr?.classList.remove('visible');
    cycleMgrBackdrop?.classList.remove('visible');
  }

  btnCycleManage?.addEventListener('click', openCycleMgr);
  cycleMgrClose?.addEventListener('click', closeCycleMgr);
  cycleMgrBackdrop?.addEventListener('click', closeCycleMgr);
  cycleMgrTabCycle?.addEventListener('click', () => { mgrPool = 'cycle'; renderCycleMgrList(); });
  cycleMgrTabPhase?.addEventListener('click', () => { mgrPool = 'phase'; renderCycleMgrList(); });
  cycleMgrAll?.addEventListener('click', () => {
    if (mgrPool === 'phase') {
      const fxId = core.activeId();
      if (fxId) savePhaseExcludedFor(fxId, new Set());
    } else {
      saveCycleExcluded(new Set());
    }
    renderCycleMgrList();
  });
  cycleMgrNone?.addEventListener('click', () => {
    if (mgrPool === 'phase') {
      const fxId  = core.activeId();
      const steps = getActivePhaseSteps();
      if (fxId && steps) savePhaseExcludedFor(fxId, new Set(steps.map((_, i) => i)));
    } else {
      saveCycleExcluded(new Set(mesh.ids()));
    }
    renderCycleMgrList();
  });
  // Repaint when the active quale changes so the highlighted "active" row
  // (cycle pool) and the per-quale step list (phase pool) stay in sync if the
  // manager happens to be open. (When the modal is closed, renderCycleMgrList()
  // reruns on next open anyway, so this is only for the "manager open while
  // user cycles via V/N keys" case.)
  document.addEventListener('keydown', (ev) => {
    if (ev.key === 'Escape' && cycleMgr?.classList.contains('visible')) {
      closeCycleMgr();
    }
  });

  // ── Controls / macropad reference modal ──────────────────────────────────
  // The full key + knob map, including the rig/looper performance keys and the
  // knob CCs that aren't in the always-on #hints strip. Opened with ? or by
  // clicking the hints strip; same backdrop / × / Esc dismissal as the cycle
  // manager.
  const controlsPanel    = document.getElementById('controls-panel');
  const controlsBackdrop = document.getElementById('controls-backdrop');
  const controlsClose    = document.getElementById('controls-close');
  const hintsStrip       = document.getElementById('hints');
  function openControls() {
    closeCycleMgr();             // don't stack centred modals
    closeAllGroupsExcept(null);  // collapse the topbar auto popover behind it
    controlsPanel?.classList.add('visible');
    controlsBackdrop?.classList.add('visible');
  }
  function closeControls() {
    controlsPanel?.classList.remove('visible');
    controlsBackdrop?.classList.remove('visible');
  }
  function toggleControls() {
    if (controlsPanel?.classList.contains('visible')) closeControls();
    else openControls();
  }
  controlsClose?.addEventListener('click', closeControls);
  controlsBackdrop?.addEventListener('click', closeControls);
  hintsStrip?.addEventListener('click', openControls);
  document.addEventListener('keydown', (ev) => {
    if (ev.key === 'Escape' && controlsPanel?.classList.contains('visible')) {
      closeControls();
    }
  });


  // Render initial labels (active class will catch up below if periods > 0).
  refreshPhaseBtn();
  refreshCycleBtn();
  btnPhase.classList.toggle('active', autoPhaseSeconds > 0);
  btnCycle.classList.toggle('active', autoCycleSeconds > 0);

  // ── Strudel + Hydra ───────────────────────────────────────────────────────
  // The onPlayStateChange callback lets transport sync flow Strudel →
  // sequencer (when the user hits ▶ in the Strudel panel and sync is
  // armed, the seq panel starts too). The sequencer is created below so
  // we close over a holder that gets populated after construction —
  // by the time Strudel actually fires play, the holder is set.
  let _sequencerRef = null;
  // Forward holder for the playback-sync engine (initSyncUI, wired during
  // boot) — the strudel cps-wraps and transport callback nudge its beacon.
  let _syncRef = null;
  // Sync between strudel and sequencer is held off until BOTH panels have
  // been opened at least once this page session. On a fresh page load,
  // playing strudel before the user has ever seen the sequencer (or vice
  // versa) shouldn't auto-drive the other engine — they haven't opted in.
  // A panel restored from the previous session via wasOpenLastSession→
  // open() counts as opened, so reloads of an established setup behave
  // normally.
  function bothPanelsOpened() {
    return !!(strudel?.hasBeenOpened?.() && _sequencerRef?.hasBeenOpened?.());
  }
  const strudel = createStrudelHydra({
    audio,
    getField: () => core.field,
    setParam: (fxId, paramId, value) => core.setParam(fxId, paramId, value),
    scopeCanvas: document.getElementById('test-canvas'),
    // Which hands-off timers are running, read fresh at every roll — the
    // random-pattern generator parks the lane that would fight each one
    // instead of shipping two masters for one knob (see patterns.js).
    autoModes: () => ({ cycle: autoCycleSeconds > 0, phase: autoPhaseSeconds > 0 }),
    // api-echo (training mode): transport/volume gestures teach their calls.
    onEcho: (expr, key) => echo.log(expr, key),
    onPlayStateChange: (playing) => {
      // A leader's play/stop should reach followers within a beacon tick.
      try { _syncRef?.notifyTransport?.(); } catch {}
      const seq = _sequencerRef;
      if (!seq?.isSyncOn?.()) return;
      if (!bothPanelsOpened()) return;
      try {
        if (playing) seq.playFromStrudel?.();
        else         seq.stopFromStrudel?.();
      } catch (e) { console.warn('[qualia] seq follow strudel transport failed:', e); }
    },
  });

  // ── Pattern sequencer (tone.js, second programmable audio source) ────────
  // Bidirectional CPS sync with Strudel. Two delivery paths, tried in
  // order so the toggle works regardless of which Strudel REPL build is
  // loaded:
  //   1. `strudel.getScheduler().setCps(v)` — direct call into the
  //      Strudel runtime. Most reliable; doesn't depend on whether the
  //      eval scope ever publishes setcps as a global.
  //   2. `globalThis.setcps(v)` — fallback for older Strudel builds.
  //
  // Reverse direction (Strudel → sequencer) gets installed as soon as
  // either hook becomes available: we monkey-patch scheduler.setCps if
  // present and globalThis.setcps if present, and either fires
  // `applyCpsFromStrudel` so a `setcps(2)` inside an evaluated pattern
  // bumps the sequencer's CPS to match.
  //
  // `isReady()` exposes "have we found at least one delivery path" so
  // the sequencer panel can paint a status indicator next to the sync
  // checkbox — without it, the user has no way to tell the difference
  // between "sync is armed but Strudel isn't loaded yet" and "sync is
  // broken".
  let _strudelSetCpsTimer = null;
  let _strudelGlobalWrapped = false;
  let _strudelSchedWrapped  = false;
  const _strudelReadyListeners = new Set();
  function strudelSyncReady() {
    if (_strudelGlobalWrapped) return true;
    if (_strudelSchedWrapped)  return true;
    // The wrap may not have happened yet but if either path EXISTS the
    // outbound direction will work — that's enough to call ourselves
    // connected from the user's POV.
    if (typeof globalThis.setcps === 'function') return true;
    try {
      const sched = strudel?.getScheduler?.();
      if (sched && typeof sched.setCps === 'function') return true;
    } catch {}
    return false;
  }
  function notifyStrudelReadyChange() {
    for (const cb of _strudelReadyListeners) {
      try { cb(strudelSyncReady()); } catch {}
    }
  }
  const seqSyncStrudel = {
    setCpsDebounced: (v) => {
      if (_strudelSetCpsTimer) clearTimeout(_strudelSetCpsTimer);
      _strudelSetCpsTimer = setTimeout(() => {
        _strudelSetCpsTimer = null;
        if (!bothPanelsOpened()) return;
        // Snap the cycle epoch at the OLD cps before delivery so the
        // sequencer's phase-align math stays exact across tempo edits.
        // The wrap also fires reanchorEpoch, but the wrap may not be
        // installed yet on first run — this is the belt to that
        // suspenders.
        try { strudel?.reanchorEpoch?.(+v); } catch {}
        let delivered = false;
        try {
          const sched = strudel?.getScheduler?.();
          if (sched && typeof sched.setCps === 'function') {
            sched.setCps(v);
            delivered = true;
          }
        } catch {}
        if (!delivered) {
          try { if (typeof globalThis.setcps === 'function') { globalThis.setcps(v); delivered = true; } } catch {}
        }
      }, 150);
    },
    // Phase-alignment surface for the sequencer. `null` returns mean
    // "couldn't probe / nothing to align to"; sequencer falls back to
    // unaligned scheduling.
    getSecondsUntilNextStrudelBoundary: () => {
      try { return strudel?.getSecondsUntilNextStrudelBoundary?.() ?? null; }
      catch { return null; }
    },
    // Absolute audible cycle position {pos, cps}, for phase-locking a
    // multi-cycle sequencer pattern to Strudel's cycle (not just the nearest
    // single-cycle boundary).
    getStrudelCyclePos: () => {
      try { return strudel?.getStrudelCyclePos?.() ?? null; }
      catch { return null; }
    },
    getStrudelCps: () => {
      try { return strudel?.getStrudelCps?.() ?? null; }
      catch { return null; }
    },
    isStrudelPlaying: () => {
      try { return !!strudel?.isPlaying?.(); } catch { return false; }
    },
    // True once Strudel's scheduler has anchored since the current play —
    // the sequencer polls this to auto-realign a fresh sync-play once the
    // cold boundary probe has become accurate.
    isStrudelSchedulerFresh: () => {
      try { return !!strudel?.isSchedulerFresh?.(); } catch { return false; }
    },
    // Transport sync — sequencer asks us to mirror its play/stop into
    // Strudel. `fromSync: true` tells strudel-hydra to suppress its
    // onPlayStateChange callback for this invocation, breaking the
    // play→play→play feedback loop.
    playStrudel: () => {
      if (!bothPanelsOpened()) return;
      try { strudel?.play?.({ fromSync: true }); }
      catch (e) { console.warn('[qualia] strudel follow seq play failed:', e); }
    },
    stopStrudel: () => {
      if (!bothPanelsOpened()) return;
      try { strudel?.stop?.({ fromSync: true }); }
      catch (e) { console.warn('[qualia] strudel follow seq stop failed:', e); }
    },
    isReady: strudelSyncReady,
    onReadyChange: (cb) => {
      _strudelReadyListeners.add(cb);
      return () => _strudelReadyListeners.delete(cb);
    },
    // Title sync — sequencer uses these to default its name from the
    // strudel @title, to push a renamed sequencer pattern back into the
    // strudel buffer when sync is on, and to listen for @title changes
    // (random rolls, pattern loads, manual edits) so the sequencer name
    // can mirror them in real time. getStrudelTitle is intentionally
    // un-gated — it's a one-shot read at sequencer init to seed the
    // default pattern name, not a runtime sync event.
    getStrudelTitle: () => {
      try { return strudel?.patterns?.getCurrentTitle?.() || ''; }
      catch { return ''; }
    },
    setStrudelTitle: (name) => {
      if (!bothPanelsOpened()) return;
      try { strudel?.patterns?.setTitle?.(name); }
      catch (e) { console.warn('[qualia] strudel setTitle failed:', e); }
    },
    onStrudelTitleChange: (cb) => {
      if (typeof cb !== 'function') return () => {};
      const gated = (title) => { if (bothPanelsOpened()) cb(title); };
      try { return strudel?.patterns?.onTitleChange?.(gated) || (() => {}); }
      catch { return () => {}; }
    },
  };
  const sequencer = createSequencer({ audio, syncStrudel: seqSyncStrudel });
  _sequencerRef = sequencer;

  // ── Looper station (third programmable audio source) ─────────────────────
  // Reads the same Strudel cycle clock as the sequencer (cycle position, cps,
  // boundary) to snap record IN/OUT and phase-lock loop playback. It only
  // *reads* the clock — it doesn't drive Strudel transport — so the existing
  // seqSyncStrudel adapter is reused as-is.
  const looper = createLooper({ audio, syncStrudel: seqSyncStrudel });
  // Duo vox preset takes interface input 2 — the rig must then hear input 1
  // only. Its default 'mono' sums L+R, which would pull player 2 through the
  // pedalboard (doubled on the speakers, and into player a's duo ring).
  window.addEventListener('qualia:vox-preset', (e) => {
    if (e.detail?.key !== 'duo') return;
    const ch = looper.getConfig?.()?.channels;
    if (ch === 'mono' || ch === 'stereo') {
      looper.setConfig({ channels: 'left' });
      echo.log(`qualia.rig.channels('left')   // duo: rig = input 1, vox = input 2`);
    }
  });

  // ── Pitch → modulation channels (audio.pitch / audio.pitchClass) ──────────
  // Detect the clean guitar/steel pitch off the rig tuner and expose it as
  // modulation channels, so any fx knob can track WHAT NOTE is being played
  // (map audio.pitchClass → hue for an instantly musical, note-locked look).
  // Realtime-safe: gated on the rig actually capturing, throttled to ~20 Hz
  // (pitch doesn't move fast, and detection is O(n·lag)), allocation-free, and
  // try/catch-guarded on the onTick hot path. When silent/unvoiced the last
  // note is HELD (pitchClass) so hue doesn't strobe, and pitchConf falls to 0
  // so a quale can fade on gaps. Values are 0 with no rig — identity for any
  // modulator, exactly like the crowd channels.
  const PITCH_MIN_HZ = 60, PITCH_MAX_HZ = 1200;
  const PITCH_LOG_MIN = Math.log2(PITCH_MIN_HZ), PITCH_LOG_SPAN = Math.log2(PITCH_MAX_HZ) - PITCH_LOG_MIN;
  const PITCH_INTERVAL_MS = 50;   // ~20 Hz detection
  let _pitchLastMs = 0, _pitchClassEma = 0, _pitchEma = 0, _pitchConfEma = 0, _pitchClassInit = false;
  core.onTick((field) => {
    const now = field.time * 1000;
    if (now - _pitchLastMs < PITCH_INTERVAL_MS) {
      // Between detections: keep decaying confidence so a note release fades.
      _pitchConfEma *= 0.9;
      field.audio.pitchConf = _pitchConfEma;
      return;
    }
    _pitchLastMs = now;
    let hz = -1;
    try { hz = looper.getInputPitchHz(); } catch {}
    if (hz > 0) {
      const cls = ((Math.log2(hz) % 1) + 1) % 1;            // 0..1 within the octave
      const norm = Math.max(0, Math.min(1, (Math.log2(hz) - PITCH_LOG_MIN) / PITCH_LOG_SPAN));
      // Circular EMA on pitch class so wrapping (B→C) takes the short way round.
      if (!_pitchClassInit) { _pitchClassEma = cls; _pitchClassInit = true; }
      else {
        let d = cls - _pitchClassEma;
        if (d > 0.5) d -= 1; else if (d < -0.5) d += 1;
        _pitchClassEma = ((_pitchClassEma + d * 0.35) % 1 + 1) % 1;
      }
      _pitchEma += (norm - _pitchEma) * 0.35;
      _pitchConfEma += (1 - _pitchConfEma) * 0.5;
    } else {
      _pitchConfEma *= 0.8;   // unvoiced: hold the note, fade confidence
    }
    field.audio.pitch = _pitchEma;
    field.audio.pitchClass = _pitchClassEma;
    field.audio.pitchConf = _pitchConfEma;
  });

  // ── Editor-open viz throttle ──────────────────────────────────────────────
  // While the Strudel or sequencer editor panel is visible the user is likely
  // live-coding, and each re-eval/reschedule competes with the fx render for
  // the main thread → the main-thread cyclist drops notes ("skip query: too
  // late"). Cap the viz to free that budget the whole time an editor is open,
  // then release it when both close. Layered on top of the user's render-cap
  // (the stricter wins via core.setAuxFps), so a manual cap below this still
  // holds and 'max' is restored on close. Polled on onTick (full rAF rate, not
  // gated by the viz cap) so re-opening is detected even while throttled; acts
  // only on a transition. Tune EDITOR_VIZ_FPS to taste.
  //
  // The rig panel is deliberately NOT in this test. It is open for most of a
  // set (pedalboard, tuner, loops — mini mode and zen included), nobody types
  // into it, and the cap reaches the projector window and recordings too: with
  // it counted as an "editor", the whole show ran at 15 fps.
  const EDITOR_VIZ_FPS = 15;
  let _editorViewOpen = null;   // null = unknown, force first sync
  core.onTick(() => {
    const open = strudel.isOpen() || sequencer.isOpen();
    if (open === _editorViewOpen) return;
    _editorViewOpen = open;
    core.setAuxFps(open ? EDITOR_VIZ_FPS : 0);
  });

  // Console knob to A/B the reactivity cadence (audio.tick + reactivity
  // listeners). Default 60Hz; on a 144Hz panel it auto-snaps to ~48. Lower
  // trims main-thread load (helps the cyclist) at the cost of slightly coarser
  // beat reactivity. e.g. qualia.setReactFps(40). 0 = every rAF tick (old
  // behavior). strudel-hydra owns globalThis.qualia; extend it here where core
  // is in scope.
  if (typeof globalThis !== 'undefined' && globalThis.qualia) {
    globalThis.qualia.setReactFps = (fps) => core.setReactFps(fps);
    globalThis.qualia.getReactFps = () => core.getReactFps();
    // DPR cap — the biggest GPU lever on a high-res / large display. Default
    // 1.5; drop toward 1.0 to cut fragment work ~2.25x when GPU-bound. Not
    // persisted (console-only A/B): qualia.setDprCap(1.0).
    globalThis.qualia.setDprCap = (n) => core.setDprCap(n);
    globalThis.qualia.getDprCap = () => core.getDprCap();
  }

  // ── Vocoder (mic-driven channel vocoder for live narration) ─────────────
  // Owns its own AudioContext + getUserMedia stream so it can route to the
  // speakers without entangling with the analysis path or the strudel
  // mute-patch. Follows whichever mic the topbar picker is currently on.
  // Harmonizer drives the vocoder's carrier into a chord (the "robot choir").
  // It owns no audio — the vocoder subscribes to its onChange and retunes its
  // carrier pool. Created first so it can be handed to createVocoder.
  const harmonizer = createHarmonizer();
  const vocoder = createVocoder({
    getDeviceId:  () => audio.getCurrentMicId(),
    onFeedChange: () => syncVocoderFeed(),
    harmonizer,
  });
  _vocoderRef = vocoder;

  // ── Modem simulator (dial-up tone generator) ─────────────────────────────
  // A performance sound-generator (modem.js): dial tone / DTMF / answer tone /
  // V.8 warble / V.32 carrier, and honest 300-baud FSK of real bytes. Owns its
  // own AudioContext like the vocoder; page-init adopts its analyser as the
  // 'modem' source whenever it's audible, so the chirps drive the visuals and
  // land in recordings. onFeedChange fires at the start/end of every sound.
  const modem = createModem({ onFeedChange: () => syncModemFeed() });

  // ── Mixer + clip metering ────────────────────────────────────────────────
  // One panel gathering every track's level / mute / limiter, with live peak
  // meters + clip LEDs fed by audio.getLevels(). Created last so all the
  // source modules (strudel, sequencer, looper, vocoder, mic) are in scope.
  const mixer = createMixer({
    audio, strudel, sequencer, looper, vocoder, filePlayer,
    // api-echo (training mode): fader/mute/limiter gestures teach their calls.
    onEcho: (expr, key) => echo.log(expr, key),
  });

  // ── Set-level fade (fade.js) ─────────────────────────────────────────────
  // qualia.fadeOut(sec)/fadeIn(sec): every audio engine ramps natively in its
  // own context, the #stage-fade scrim rides a CSS transition, and the
  // recorder composite mirrors fader.visualLevel() so recordings fade too.
  const fader = createFader({ audio, strudel, sequencer, looper, vocoder });

  // ── API echo (training mode) ─────────────────────────────────────────────
  // The virtual console strip that prints each UI action's qualia.* code
  // equivalent (echo.js). UI-origin hooks are sprinkled where the USER acts
  // (button/select/slider listeners), so pattern lanes and auto modes don't
  // spam it; the param feed rides core.onUserParam, which code-driven
  // setParam never fires. Default off — toggled by the diag card row or
  // qualia.echo(true).
  const echo = createEcho();
  // Picking a shade fragment in its panel prints the call that does the same.
  setShadeEcho((name) => echo.log(`qualia.shade(${fmtVal(name || 'builtin')})`));
  // Config-object controls (card sliders/selects/toggles) echo as a one-key
  // patch — `qualia.mosh({ smear: 0.4 })` — keyed per field so a drag
  // rewrites one line instead of scrolling the strip. A function
  // declaration, so card wiring above this point can call it at click time.
  function echoCfg(call, key, v) {
    echo.log(`${call}({ ${key}: ${fmtVal(v)} })`, `${call}:${key}`);
  }
  core.onUserParam((id, value) =>
    echo.log(`qualia.set('${id}', ${fmtVal(value)})`, `set:${id}`));
  const btnApiEcho = document.getElementById('btn-api-echo');
  function refreshEchoBtn() {
    if (!btnApiEcho) return;
    btnApiEcho.textContent = echo.isEnabled() ? 'on' : 'off';
    btnApiEcho.classList.toggle('active', echo.isEnabled());
    btnApiEcho.setAttribute('aria-pressed', String(echo.isEnabled()));
  }
  function setEchoEnabled(on) { echo.setEnabled(on); refreshEchoBtn(); return echo.isEnabled(); }
  refreshEchoBtn();
  btnApiEcho?.addEventListener('click', () => setEchoEnabled(!echo.isEnabled()));
  // Tether echo — the phone remote's commands print as "tether transmission"
  // lines with their code (tether-echo.js wraps the sync deps below).
  const btnTetherEcho = document.getElementById('btn-tether-echo');
  function refreshTetherEchoBtn() {
    if (!btnTetherEcho) return;
    const on = echo.isTetherEnabled();
    btnTetherEcho.textContent = on ? 'on' : 'off';
    btnTetherEcho.classList.toggle('active', on);
    btnTetherEcho.setAttribute('aria-pressed', String(on));
  }
  function setTetherEchoEnabled(on) { echo.setTetherEnabled(on); refreshTetherEchoBtn(); return echo.isTetherEnabled(); }
  refreshTetherEchoBtn();
  btnTetherEcho?.addEventListener('click', () => setTetherEchoEnabled(!echo.isTetherEnabled()));
  // …and whether transmissions stay on screen through zen mode.
  const btnTetherEchoZen = document.getElementById('btn-tether-echo-zen');
  function refreshTetherEchoZenBtn() {
    if (!btnTetherEchoZen) return;
    const on = echo.isTetherZen();
    btnTetherEchoZen.textContent = on ? 'on' : 'off';
    btnTetherEchoZen.classList.toggle('active', on);
    btnTetherEchoZen.setAttribute('aria-pressed', String(on));
  }
  function setTetherEchoZen(on) { echo.setTetherZen(on); refreshTetherEchoZenBtn(); return echo.isTetherZen(); }
  refreshTetherEchoZenBtn();
  btnTetherEchoZen?.addEventListener('click', () => setTetherEchoZen(!echo.isTetherZen()));
  // …and how long each transmission stays up before fading (0 = never).
  const selTetherFade = document.getElementById('tether-echo-fade');
  function refreshTetherFadeSel() {
    if (!selTetherFade) return;
    const v = String(echo.getTetherFade());
    // A code-set value off the menu (qualia.tetherEchoFade(17)) gets its own option.
    if (![...selTetherFade.options].some(o => o.value === v)) {
      const o = document.createElement('option');
      o.value = v; o.textContent = `${v} s`;
      selTetherFade.appendChild(o);
    }
    selTetherFade.value = v;
  }
  function setTetherFade(sec) { echo.setTetherFade(sec); refreshTetherFadeSel(); return echo.getTetherFade(); }
  refreshTetherFadeSel();
  selTetherFade?.addEventListener('change', () => setTetherFade(Number(selTetherFade.value)));

  // Topbar CLIP indicator — lights whenever ANY track hits full scale, even
  // with the mixer panel closed (event-driven off audio.onClipChange, so no
  // extra polling). Click it to jump straight to the mixer.
  const clipIndicator = document.getElementById('clip-indicator');
  if (clipIndicator) {
    audio.onClipChange((on) => clipIndicator.classList.toggle('lit', on));
    clipIndicator.addEventListener('click', () => mixer.open());
  }

  // Mixer surface on the live-coding hook — drive any track's level/mute/limiter
  // by id ('mic','rig','strudel','seq','vox'), e.g.
  // qualia.mixer.setLevel('strudel', 0.7). strudel-hydra owns globalThis.qualia.
  if (typeof globalThis !== 'undefined' && globalThis.qualia) {
    globalThis.qualia.mixer = {
      open:       () => mixer.open(),
      close:      () => mixer.close(),
      setLevel:   (id, v)  => mixer.setLevel(id, v),
      setMuted:   (id, on) => mixer.setMuted(id, on),
      setLimiter: (id, on) => mixer.setLimiter(id, on),
      isClipping: () => audio.isClipping(),
    };
  }

  // Adopt or release the vocoder's output analyser as an audio source named
  // 'vocoder'. When the panel's feed toggle is on and the vocoder is live,
  // its vocoded signal joins strudel + sequencer in the analysis + recordable
  // mix — gated, like every source, by the current audio mode's filter.
  // Re-runs on every vocoder start / stop / graph rebuild / toggle.
  function syncVocoderFeed() {
    try {
      const an   = vocoder.getFeedAnalyser?.();
      const vctx = vocoder.getContext?.();
      if (vocoder.isActive?.() && vocoder.isFeedEnabled?.() && an && vctx) {
        audio.adoptAnalyser(vctx, an, 'vocoder');
      } else {
        audio.releaseAdopted('vocoder');
      }
    } catch (e) {
      console.warn('[qualia] vocoder feed sync failed:', e);
    }
  }

  // Adopt/release the modem's output analyser as the 'modem' audio source —
  // present only while the modem is actually sounding (modem.js calls this at
  // the start and end of every command/data/connect). Gated, like every source,
  // by the current audio mode's filter.
  function syncModemFeed() {
    try {
      const an   = modem.getFeedAnalyser?.();
      const mctx = modem.getContext?.();
      if (modem.isActive?.() && an && mctx) audio.adoptAnalyser(mctx, an, 'modem');
      else audio.releaseAdopted('modem');
    } catch (e) {
      console.warn('[qualia] modem feed sync failed:', e);
    }
  }

  // Wrap both directions of CPS as soon as either hook appears. We poll
  // because Strudel lazy-loads on first panel open and its scheduler
  // takes a beat after that to materialise. Stop polling once both are
  // wrapped — re-mounts of the editor (pattern swap) reset
  // _strudelSchedWrapped so we'll wrap the new scheduler on the next
  // tick.
  const _strudelSyncPoll = setInterval(() => {
    let progressed = false;
    if (!_strudelGlobalWrapped && typeof globalThis.setcps === 'function') {
      const orig = globalThis.setcps;
      globalThis.setcps = function (v) {
        // Snap the strudel-side cycle epoch at the OLD cps before the
        // scheduler picks up the new value — keeps phase-align math
        // exact for the sequencer's next boundary probe.
        try { strudel?.reanchorEpoch?.(+v); } catch {}
        if (bothPanelsOpened()) {
          try { sequencer.applyCpsFromStrudel(+v); } catch {}
        }
        try { _syncRef?.notifyCpsChanged?.(); } catch {}
        return orig.call(this, v);
      };
      _strudelGlobalWrapped = true;
      progressed = true;
    }
    if (!_strudelSchedWrapped) {
      try {
        const sched = strudel?.getScheduler?.();
        if (sched && typeof sched.setCps === 'function' && !sched.__qualiaWrapped) {
          const orig = sched.setCps.bind(sched);
          sched.setCps = function (v) {
            try { strudel?.reanchorEpoch?.(+v); } catch {}
            if (bothPanelsOpened()) {
              try { sequencer.applyCpsFromStrudel(+v); } catch {}
            }
            try { _syncRef?.notifyCpsChanged?.(); } catch {}
            return orig(v);
          };
          sched.__qualiaWrapped = true;
          _strudelSchedWrapped = true;
          progressed = true;
        }
      } catch {}
    }
    if (progressed) notifyStrudelReadyChange();
    // Once both directions are wrapped there's nothing left to discover —
    // stop polling. (If Strudel later swaps in a new scheduler instance
    // via pattern reload, the existing wrapped function lives on the
    // prototype's reference; we accept that small risk to avoid forever
    // ticking. A future fix could re-arm on strudel.onEditorMount().)
    if (_strudelGlobalWrapped && _strudelSchedWrapped) {
      clearInterval(_strudelSyncPoll);
    }
  }, 250);

  // ── Cursor fx (pointer-trail overlay) ─────────────────────────────────────
  const cursorFx = createCursorFx();
  cursorFx.loadStored();
  const btnCursor = document.getElementById('btn-cursor');
  function refreshCursorBtn() {
    const m = cursorFx.getMode();
    btnCursor.textContent = m === 'off' ? 'cursor off' : `cursor ${m}`;
    btnCursor.classList.toggle('active', m !== 'off');
  }
  refreshCursorBtn();
  btnCursor?.addEventListener('click', () => {
    cursorFx.cycle();
    refreshCursorBtn();
  });

  // Now that every reactive state variable (overlay, glitchModes,
  // autoPhaseSeconds, autoCycleSeconds, ...) is bound, hook
  // settings.save so each persistence write also re-evaluates the
  // group trigger dots. Earlier wraps would hit TDZ on the let
  // bindings; wrapping here keeps the dot in sync with whichever
  // toggle the user just flipped without each handler having to
  // remember to call refreshGroupActiveDots itself.
  const _origSettingsSave = settings.save.bind(settings);
  settings.save = function patchedSave() {
    _origSettingsSave();
    try { refreshGroupActiveDots(); } catch {}
  };
  // Initial paint — kicks the dots after every let has bound, since
  // the earlier rAF-based init runs before this wrap is installed.
  refreshGroupActiveDots();

  // ── Strudel tabs + pattern manager UI ─────────────────────────────────────
  const tabBar       = document.getElementById('strudel-tabs');
  const editorPane   = document.getElementById('strudel-mount');
  const patternsPane = document.getElementById('strudel-patterns');
  const funcsPane    = document.getElementById('strudel-funcs');
  const soundsPane   = document.getElementById('strudel-sounds');
  const patListEl    = document.getElementById('pat-list');
  const funcListEl   = document.getElementById('func-list');
  const soundListEl  = document.getElementById('sound-list');
  const funcSearch   = document.getElementById('func-search');
  const soundSearch  = document.getElementById('sound-search');
  function setStrudelTab(name) {
    tabBar?.querySelectorAll('.sp-tab').forEach(t =>
      t.classList.toggle('active', t.dataset.tab === name));
    if (editorPane)   editorPane.style.display   = name === 'editor'   ? '' : 'none';
    if (patternsPane) patternsPane.style.display = name === 'patterns' ? 'flex' : 'none';
    if (funcsPane)    funcsPane.style.display    = name === 'funcs'    ? 'flex' : 'none';
    if (soundsPane)   soundsPane.style.display   = name === 'sounds'   ? 'flex' : 'none';
    if (name === 'patterns') renderPatternList();
    if (name === 'funcs')    renderFuncList();
    if (name === 'sounds')   renderSoundList();
  }
  tabBar?.querySelectorAll('.sp-tab').forEach(t => {
    t.addEventListener('click', () => setStrudelTab(t.dataset.tab));
  });

  function renderPatternList() {
    if (!patListEl) return;
    const list = strudel.patterns.list();
    patListEl.innerHTML = '';
    if (!list.length) {
      const empty = document.createElement('div');
      empty.className = 'sp-pat-empty';
      empty.textContent = 'no saved patterns yet — hit "save current" to add one';
      patListEl.appendChild(empty);
      return;
    }
    for (const p of list) {
      const meta = strudel.patterns.meta(p.code);
      const row = document.createElement('div');
      row.className = 'sp-pat-row';

      const metaCol = document.createElement('div');
      metaCol.className = 'sp-pat-meta';
      const nameInput = document.createElement('input');
      nameInput.className = 'sp-pat-name';
      nameInput.value = p.name;
      nameInput.title = 'rename';
      nameInput.addEventListener('change', () => {
        const next = nameInput.value.trim();
        if (next && next !== p.name) {
          strudel.patterns.update(p.id, { name: next });
          renderPatternList();
        }
      });
      const byLine = document.createElement('div');
      byLine.className = 'sp-pat-by';
      const byParts = [];
      if (meta.by)      byParts.push(`by ${meta.by}`);
      if (meta.license) byParts.push(meta.license);
      byParts.push(new Date(p.updatedAt).toLocaleDateString());
      byLine.textContent = byParts.join(' · ');
      metaCol.append(nameInput, byLine);

      const actions = document.createElement('div');
      actions.className = 'sp-pat-actions';
      const mkBtn = (label, title, fn) => {
        const b = document.createElement('button');
        b.className = 'ctrl-btn';
        b.textContent = label;
        b.title = title;
        b.addEventListener('click', fn);
        return b;
      };
      actions.append(
        mkBtn('load',     'Load into editor',      () => { setStrudelTab('editor'); strudel.patterns.load(p.id); }),
        mkBtn('clone',    'Duplicate this entry',  () => { strudel.patterns.clone(p.id); renderPatternList(); }),
        mkBtn('download', 'Download as .strudel',  () => strudel.patterns.download(p.id)),
        mkBtn('delete',   'Remove from list',      () => {
          if (confirm(`Delete "${p.name}"?`)) {
            strudel.patterns.remove(p.id);
            renderPatternList();
          }
        }),
      );
      row.append(metaCol, actions);
      patListEl.appendChild(row);
    }
  }
  document.getElementById('btn-pat-save')?.addEventListener('click', () => {
    const code = strudel.patterns.getCurrentCode();
    if (!code) return;
    // Pick a name without prompting — the row exposes inline rename, so a
    // blocking dialog just gets in the way of save-fast workflows.
    // Prefer the @title metadata when present; otherwise stamp with the
    // local time so the entry is at least uniquely identifiable. Re-saving
    // under an existing name OVERWRITES that entry (upsertByName) — repeat
    // saves of a titled pattern update it in place; duplicates come from
    // the clone button.
    const meta = strudel.patterns.meta(code);
    const name = meta.title
              || `pattern ${new Date().toLocaleString('sv-SE').replace(' ', ' ')}`;
    strudel.patterns.add(name);
    renderPatternList();
  });
  // Reveal the editor pane BEFORE asking strudel to instantiate the new
  // pattern — CodeMirror won't lay out inside a `display:none` container,
  // which leaves readEditorCode() empty and the auto-resume retry can
  // never reach the "stable content" stage to fire play().
  document.getElementById('btn-pat-new')?.addEventListener('click', () => {
    setStrudelTab('editor');
    strudel.patterns.newBlank();
  });
  document.getElementById('btn-pat-random')?.addEventListener('click', () => {
    setStrudelTab('editor');
    strudel.patterns.random();
  });

  // ── Strudel function reference ("funcs" tab) ──────────────────────────────
  // Curated, searchable list grouped by category. Clicking a row drops the
  // function's insert-snippet at the editor cursor and jumps back to the
  // editor so the change is visible. Render is lazy (on tab-open / search),
  // so there's no cost until the tab is used.
  // Recently-used tracking for both reference panels — a small MRU list per
  // panel in localStorage, surfaced as a "★ recently used" group at the top of
  // an unfiltered view for quick re-access.
  const RECENT_FUNCS_KEY  = 'voidstar.qualia.strudel.recentFuncs';
  const RECENT_SOUNDS_KEY = 'voidstar.qualia.strudel.recentSounds';
  const RECENT_MAX = 8;
  function loadRecent(key) {
    try { const v = JSON.parse(localStorage.getItem(key) || '[]'); return Array.isArray(v) ? v : []; }
    catch { return []; }
  }
  function pushRecent(key, id) {
    try {
      const list = loadRecent(key).filter(x => x !== id);
      list.unshift(id);
      localStorage.setItem(key, JSON.stringify(list.slice(0, RECENT_MAX)));
    } catch {}
  }
  const funcByName = new Map(STRUDEL_FUNCTIONS.map(f => [f.name, f]));

  // Copy text to the clipboard and briefly confirm on the button (mirrors the
  // qualem share-copy pattern). Fire-and-forget; silent if the API is blocked.
  function copyToClipboard(text, btn, label = 'copied!') {
    try { Promise.resolve(navigator.clipboard?.writeText(text)).catch(() => {}); } catch {}
    if (!btn) return;
    const prev = btn.textContent;
    btn.textContent = label;
    btn.classList.add('copied');
    setTimeout(() => { btn.textContent = prev; btn.classList.remove('copied'); }, 1200);
  }

  // Build one function row. Mini-notation entries render compactly (the symbol
  // + its meaning inline) so the category reads as a quick-glance cheatsheet;
  // everything else gets the full signature / doc / example layout.
  function buildFuncRow(f) {
    const compact = f.category === 'mini-notation';
    const row = document.createElement('div');
    row.className = compact ? 'sp-ref-row sp-ref-compact' : 'sp-ref-row';
    row.title = `copy  ${f.insert ?? f.name}`;

    const headRow = document.createElement('div');
    headRow.className = 'sp-ref-head';
    const name = document.createElement('span');
    name.className = 'sp-ref-name';
    name.textContent = f.name;
    headRow.appendChild(name);
    if (compact && f.doc) {
      const d = document.createElement('span');
      d.className = 'sp-ref-sig';
      d.textContent = f.doc;
      headRow.appendChild(d);
    } else if (!compact && f.signature) {
      const sig = document.createElement('span');
      sig.className = 'sp-ref-sig';
      sig.textContent = f.signature;
      headRow.appendChild(sig);
    }
    const copyBtn = document.createElement('button');
    copyBtn.className = 'sp-ref-copy';
    copyBtn.textContent = 'copy';
    copyBtn.title = `Copy  ${f.insert ?? f.name}`;
    copyBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      copyToClipboard(f.insert ?? f.name, copyBtn);
      pushRecent(RECENT_FUNCS_KEY, f.name);
    });
    headRow.appendChild(copyBtn);
    row.appendChild(headRow);

    if (!compact && f.doc) {
      const doc = document.createElement('div');
      doc.className = 'sp-ref-doc';
      doc.textContent = f.doc;
      row.appendChild(doc);
    }
    if (!compact && f.example) {
      const ex = document.createElement('div');
      ex.className = 'sp-ref-ex';
      ex.textContent = f.example;
      row.appendChild(ex);
    }
    return row;
  }

  function renderFuncList() {
    if (!funcListEl) return;
    const q = funcSearch?.value || '';
    funcListEl.innerHTML = '';

    if (!q.trim()) {
      const recent = loadRecent(RECENT_FUNCS_KEY)
        .map(n => funcByName.get(n)).filter(Boolean).slice(0, RECENT_MAX);
      if (recent.length) {
        const head = document.createElement('div');
        head.className = 'sp-ref-cat';
        head.textContent = '★ recently used';
        funcListEl.appendChild(head);
        for (const f of recent) funcListEl.appendChild(buildFuncRow(f));
      }
    }

    const groups = groupByCategory(filterFunctions(q));
    if (!groups.length) {
      const empty = document.createElement('div');
      empty.className = 'sp-ref-empty';
      empty.textContent = 'no matching functions';
      funcListEl.appendChild(empty);
      return;
    }
    for (const [cat, entries] of groups) {
      const head = document.createElement('div');
      head.className = 'sp-ref-cat';
      head.textContent = cat;
      funcListEl.appendChild(head);
      for (const f of entries) funcListEl.appendChild(buildFuncRow(f));
    }
  }
  funcSearch?.addEventListener('input', renderFuncList);

  // ── Strudel sounds browser ("sounds" tab) ─────────────────────────────────
  // Lists the sounds Strudel currently has registered (read live from
  // superdough's soundMap), split the way strudel.cc's panel does: drum banks
  // (one row per bank, voices as chips) apart from plain samples, synths and
  // soundfonts (dense name(count) tokens). sound-groups.js does the sorting.
  // The registry fills in as banks load over the network, so the list re-reads
  // on tab-open and via ↻. Clicking a voice chip / token auditions it; copy
  // buttons (and double-click on a token) copy, never insert — that flipped tabs.
  const SOUND_VIEW_KEY = 'voidstar.qualia.sounds.view';
  let soundView = 'banks';
  try { const v = localStorage.getItem(SOUND_VIEW_KEY); if (SOUND_VIEWS.includes(v)) soundView = v; } catch {}
  const soundViewsEl = document.getElementById('sound-views');

  // Our bundled banks: plain <genre> (active collection) + <prefix><genre>.
  function customBankInfo() {
    const active = getActiveCollectionId();
    const m = new Map();
    for (const g of GENRES) {
      const about = GENRE_DESCS[g] || '';
      m.set(g, { genre: g, collection: `active · ${active}`, about, order: GENRES.indexOf(g) * 10 });
      COLLECTIONS.forEach((c, i) => m.set(c.bank + g, {
        genre: g, collection: c.remote ? `${c.id} · network` : c.id, about,
        order: GENRES.indexOf(g) * 10 + i + 1,
      }));
    }
    return m;
  }

  function copyButton(text, title, onCopy) {
    const btn = document.createElement('button');
    btn.className = 'sp-ref-copy';
    btn.textContent = 'copy';
    btn.title = `Copy  ${title ?? text}`;
    btn.addEventListener('click', (e) => { e.stopPropagation(); copyToClipboard(text, btn); onCopy?.(); });
    return btn;
  }

  // One bank line: ▶ (first voice) · name · aka / collection · voice chips ·
  // copy .bank("…"). Drum machines get a row each; our banks sit as lines
  // inside one card per genre (buildGenreCard).
  function buildBankLine(b, label) {
    const head = document.createElement('div');
    head.className = 'sp-ref-head sp-snd-line';
    const preview = document.createElement('button');
    preview.className = 'sp-ref-preview';
    preview.textContent = '▶';
    preview.title = `Preview ${b.voices[0].name}`;
    preview.addEventListener('click', (e) => { e.stopPropagation(); strudel.previewSound(b.voices[0].name, 'sample'); });
    head.appendChild(preview);
    const name = document.createElement('span');
    name.className = 'sp-ref-name sp-snd-bankname';
    name.textContent = b.name;
    head.appendChild(name);
    const tag = label ?? (b.aka.length ? `aka ${b.aka.join(', ')}` : '');
    if (tag) {
      const t = document.createElement('span');
      t.className = 'sp-ref-sig sp-snd-tag';
      t.textContent = tag;
      head.appendChild(t);
    }
    const voices = document.createElement('span');
    voices.className = 'sp-snd-tokens';
    for (const v of b.voices) voices.appendChild(buildSoundToken({ name: v.name, type: 'sample', count: v.count }, v.voice));
    head.appendChild(voices);
    head.appendChild(copyButton(`.bank("${b.name}")`));
    return head;
  }
  function buildBankRow(b) {
    const row = document.createElement('div');
    row.className = 'sp-ref-row';
    row.appendChild(buildBankLine(b));
    return row;
  }
  // One genre of our bundled banks: the genre's sound, then a line per
  // collection (bare name = active collection first).
  function buildGenreCard(genre, banks) {
    const row = document.createElement('div');
    row.className = 'sp-ref-row';
    const head = document.createElement('div');
    head.className = 'sp-ref-head';
    const name = document.createElement('span');
    name.className = 'sp-ref-name';
    name.textContent = genre;
    head.appendChild(name);
    const doc = document.createElement('span');
    doc.className = 'sp-ref-sig sp-snd-about';
    doc.textContent = GENRE_DESCS[genre] || '';
    head.appendChild(doc);
    row.appendChild(head);
    for (const b of banks) row.appendChild(buildBankLine(b, b.info.collection));
    return row;
  }

  // A dense name(count) token: click auditions, double-click copies the name.
  function buildSoundToken(s, label = s.name) {
    const tok = document.createElement('button');
    tok.className = 'sp-snd-tok';
    tok.textContent = label;
    if (s.count > 1) {
      const n = document.createElement('span');
      n.className = 'sp-snd-count';
      n.textContent = `(${s.count})`;
      tok.appendChild(n);
    }
    tok.title = `${s.name} — click to hear, double-click to copy`;
    tok.addEventListener('click', (e) => { e.stopPropagation(); strudel.previewSound(s.name, s.type); });
    tok.addEventListener('dblclick', (e) => {
      e.stopPropagation();
      copyToClipboard(s.name);
      pushRecent(RECENT_SOUNDS_KEY, s.name);
      tok.classList.add('copied');
      setTimeout(() => tok.classList.remove('copied'), 900);
    });
    return tok;
  }
  function appendTokens(items) {
    const wrap = document.createElement('div');
    wrap.className = 'sp-snd-tokens';
    for (const s of items) wrap.appendChild(buildSoundToken(s));
    soundListEl.appendChild(wrap);
  }
  function appendHead(text) {
    const head = document.createElement('div');
    head.className = 'sp-ref-cat';
    head.textContent = text;
    soundListEl.appendChild(head);
  }

  function renderSoundViews(counts) {
    if (!soundViewsEl) return;
    soundViewsEl.innerHTML = '';
    for (const v of SOUND_VIEWS) {
      if (v !== soundView && !counts[v]) continue;   // hide empty views (e.g. "other")
      const chip = document.createElement('button');
      chip.className = 'sp-snd-view' + (v === soundView ? ' active' : '');
      chip.textContent = `${v} ${counts[v]}`;
      chip.addEventListener('click', () => {
        soundView = v;
        try { localStorage.setItem(SOUND_VIEW_KEY, v); } catch {}
        renderSoundList();
      });
      soundViewsEl.appendChild(chip);
    }
  }

  // kit.use() / the sequencer's source picker re-points the plain genre banks —
  // refresh the 'active · …' labels if the list is already showing.
  onActiveCollectionChange(() => { if (soundListEl?.childElementCount) renderSoundList(); });
  function renderSoundList() {
    if (!soundListEl) return;
    soundListEl.innerHTML = '';
    const all = strudel.listSounds();
    if (!all.length) {
      renderSoundViews({});
      const empty = document.createElement('div');
      empty.className = 'sp-ref-empty';
      empty.textContent = 'sounds still loading — press ▶ once, then ↻ to refresh';
      soundListEl.appendChild(empty);
      return;
    }
    const q = (soundSearch?.value || '').trim().toLowerCase();
    const custom = customBankInfo();
    const groups = filterGroups(groupSounds(all, custom), q);
    const counts = Object.fromEntries(SOUND_VIEWS.map((v) => [v, groups[v].length]));
    renderSoundViews(counts);

    if (soundView === 'banks') {
      const ours = groups.banks.filter((b) => b.info).sort((a, b) => a.info.order - b.info.order);
      const theirs = groups.banks.filter((b) => !b.info);
      if (ours.length) {
        appendHead(`voidstar banks (${ours.length}) · <collection><genre>, bare genre = active collection`);
        const byGenre = new Map();
        for (const b of ours) {
          if (!byGenre.has(b.info.genre)) byGenre.set(b.info.genre, []);
          byGenre.get(b.info.genre).push(b);
        }
        for (const [genre, banks] of byGenre) soundListEl.appendChild(buildGenreCard(genre, banks));
      }
      if (theirs.length) {
        appendHead(`drum machines (${theirs.length})`);
        for (const b of theirs) soundListEl.appendChild(buildBankRow(b));
      }
    } else {
      const items = groups[soundView] || [];
      if (!q && soundView === 'samples') {
        const byName = new Map(items.map((s) => [s.name, s]));
        const recent = loadRecent(RECENT_SOUNDS_KEY).map((n) => byName.get(n)).filter(Boolean).slice(0, RECENT_MAX);
        if (recent.length) { appendHead('★ recently used'); appendTokens(recent); }
      }
      if (items.length) {
        appendHead(`${soundView} (${items.length}) · click to hear, double-click to copy`);
        appendTokens(items);
      }
    }
    if (!soundListEl.children.length) {
      const empty = document.createElement('div');
      empty.className = 'sp-ref-empty';
      const elsewhere = SOUND_VIEWS.filter((v) => v !== soundView && counts[v]);
      empty.textContent = elsewhere.length
        ? `no matching ${soundView} — try ${elsewhere.map((v) => `${v} (${counts[v]})`).join(', ')}`
        : 'no matching sounds';
      soundListEl.appendChild(empty);
    }
  }
  soundSearch?.addEventListener('input', renderSoundList);
  document.getElementById('btn-sound-refresh')?.addEventListener('click', renderSoundList);

  // ── Sequencer pattern-manager toolbar ────────────────────────────────────
  // Same shape as the Strudel toolbar above so the user has muscle memory:
  // save current grid, drop to a blank one, or roll a new groove.
  document.getElementById('btn-seq-pat-save')?.addEventListener('click', () => {
    sequencer.patterns.add();
    // Switch to the patterns tab so the freshly-saved entry is visible.
    document.querySelector('#sequencer-tabs .sp-tab[data-tab="patterns"]')?.click();
  });
  document.getElementById('btn-seq-pat-new')?.addEventListener('click', () => {
    document.querySelector('#sequencer-tabs .sp-tab[data-tab="grid"]')?.click();
    sequencer.patterns.newBlank();
  });
  document.getElementById('btn-seq-pat-random')?.addEventListener('click', () => {
    document.querySelector('#sequencer-tabs .sp-tab[data-tab="grid"]')?.click();
    sequencer.patterns.random();
  });

  // ── Qualem (state snapshots) ─────────────────────────────────────────────
  // A "qualem" is the singular noun for one entire macro-experience: every
  // fx's params + modweights, top-level toggles, audio + pose + overlay
  // settings, glitch modes, auto-phase/cycle, camera transform, cycle-pool
  // exclusions, the live strudel pattern, the sequencer model, vocoder
  // config, and panel layout. Captured into a JSON document; recall
  // restores the full setup live (no page reload).
  //
  // Capture is sparse by default — for each fx we diff against the schema
  // defaults so future builds whose defaults shift don't lock the user
  // into stale values, and so URL-encoded payloads stay small. The list
  // is keyed under `voidstar.qualia.qualem.list`.
  //
  // Sharing: each row + a toolbar button open a popover with a self-
  // contained URL (`#q=<base64url-gzip-json>`) that any other instance of
  // the page can auto-apply. Hardware (mic / cam) match by stored deviceId
  // first, then label / fuzzy label / facingMode; full enumeration-based
  // fallback lives in qualem.pickBestDevice.

  const qualemListEl     = document.getElementById('qualem-list');
  const qualemFileInput  = document.getElementById('qualem-file-input');
  const qualemShare      = document.getElementById('qualem-share');
  const qualemShareBack  = document.getElementById('qualem-share-backdrop');
  const qualemShareUrl   = document.getElementById('qualem-share-url');
  const qualemShareCopy  = document.getElementById('qualem-share-copy');
  const qualemShareOpen  = document.getElementById('qualem-share-open');
  const qualemShareClose = document.getElementById('qualem-share-close');
  const qualemShareStat  = document.getElementById('qualem-share-status');

  /**
   * Scoop the entire live state into a qualem document. Sparse capture
   * (default) drops fx params that match their schema default — the rest of
   * the document records exact values, since "default" is a fuzzy concept
   * for top-level toggles whose user intent matters even when they happen
   * to coincide with the factory state.
   */
  function captureQualem({ name, full = false } = {}) {
    const isSparse  = !full;
    const activeFxId = core.activeId();
    // A knob move still waiting to be saved belongs to this look: once it is
    // written, what is stored is what is on screen.
    flushFxParams();

    // Per-fx params + modweights from localStorage covers inactive fx.
    // The active fx's *unsaved* slider edits are picked up by also overlaying
    // core.getBaseParams() on top.
    const fx = {};
    for (const mod of mesh.list()) {
      const params     = loadFxParams(mod.id);
      const modweights = loadFxModWeights(mod.id);
      const entry = {};
      if (params) {
        entry.params = isSparse ? qualem.sparseFxParams(mod, params) : params;
      }
      if (modweights && Object.keys(modweights).length) {
        entry.modweights = modweights;
      }
      const hasParams = entry.params && Object.keys(entry.params).length;
      const hasMods   = entry.modweights && Object.keys(entry.modweights).length;
      if (hasParams || hasMods) fx[mod.id] = entry;
    }
    // Overlay live (unsaved) values for the active fx.
    if (activeFxId) {
      const activeMod = mesh.get(activeFxId);
      const live      = core.getBaseParams();
      const liveParams = isSparse ? qualem.sparseFxParams(activeMod, live) : live;
      if (liveParams && Object.keys(liveParams).length) {
        fx[activeFxId] = { ...(fx[activeFxId] || {}), params: liveParams };
      }
    }

    // Name source priority: explicit arg → strudel @title (canonical user-
    // facing name; users rename strudel patterns inline so this is what they
    // expect to see) → timestamp fallback. The sequencer model.name is
    // patched to match below so all three names align.
    const strudelCode  = strudel.patterns.getCurrentCode() || '';
    const strudelTitle = parseStrudelMeta(strudelCode).title;
    const qualemName   = name
      || strudelTitle
      || `Qualem ${new Date().toLocaleString('sv-SE').slice(0, 16)}`;
    const seqModel = sequencer.patterns.getCurrent() || null;

    return {
      format:        qualem.QUALEM_FORMAT,
      schemaVersion: qualem.QUALEM_SCHEMA_VERSION,
      name:          qualemName,
      createdAt:     Date.now(),
      updatedAt:     Date.now(),
      sparse:        isSparse,
      activeFxId,
      audio: {
        mode:     audioMode,
        tunables: audio.getTunables(),
      },
      pose: {
        source:     poseSelect.value,
        smoothing:  poseSmoothingValue,
        thresholds: pose.getThresholds(),
        lingerMs:   pose.getLingerMs(),
        scale:      pose.getScale(),
        offsetX:    pose.getOffsetX(),
        offsetY:    pose.getOffsetY(),
        numPoses:   pose.getNumPoses(),
      },
      overlay: {
        skeleton:   overlay.getOption('skeleton'),
        sparks:     overlay.getOption('sparks'),
        sparkStyle: overlay.getSparkStyle(),
        aura:       overlay.getOption('aura'),
        hands:      overlay.getOption('hands'),
        nightcall:  nightcallUserOn(),   // flash-aware — never freeze a horns transient
        ripples:    overlay.getOption('ripples'),
        duoRings:   overlay.getOption('duoRings'),
        duoStrips:  overlay.getOption('duoStrips'),
        crawler:    overlay.getOption('crawler'),
        crawlerConfig: overlay.getCrawlerConfig(),
        mosh:       overlay.getMoshConfig(),
        edge:       overlay.getEdgeConfig(),
        ascii:      overlay.getAsciiConfig(),
        stitch:     overlay.getStitchConfig(),
        voxel:      overlay.getVoxelConfig(),
      },
      glitch: { ...glitchModes },
      camWalk: { on: camWalkOn, config: camWalk.getConfig() },
      logoMark: { on: logoOn, config: logoMark.getConfig() },
      auto: {
        phaseSeconds:  autoPhaseSeconds,
        phaseStyle:    autoPhaseStyle,
        phaseBeatSync: autoPhaseBeatSync,
        cycleSeconds:  autoCycleSeconds,
        cycleStyle:    autoCycleStyle,
        cycleSetMin:   autoCycleSetMin,
        cycleBeatSync: autoCycleBeatSync,
      },
      camera: {
        rotation:    getRotation(),
        mirror:      getMirror(),
        zoom:        lastZoomValue,
        videoOffset: { ...videoOffset },
        sizeIdx:     camSizeIdx,
        underOpacity: camUnderOpacity,
      },
      cards: {
        audio:  audioCard.classList.contains('collapsed'),
        pose:   poseCard?.classList.contains('collapsed') ?? true,
        diag:   document.getElementById('diag-card')?.classList.contains('collapsed') ?? true,
        params: document.getElementById('fx-card')?.classList.contains('collapsed') ?? false,
        mosh:   document.getElementById('mosh-card')?.classList.contains('collapsed') ?? true,
        edge:   document.getElementById('edge-card')?.classList.contains('collapsed') ?? true,
        ascii:  document.getElementById('ascii-card')?.classList.contains('collapsed') ?? true,
        stitch: document.getElementById('stitch-card')?.classList.contains('collapsed') ?? true,
        voxel:  document.getElementById('voxel-card')?.classList.contains('collapsed') ?? true,
        walk:   document.getElementById('walk-card')?.classList.contains('collapsed') ?? true,
        logo:   document.getElementById('logo-card')?.classList.contains('collapsed') ?? true,
        camera: cameraCard?.classList.contains('collapsed') ?? true,
        qualem: document.getElementById('qualem-card')?.classList.contains('collapsed') ?? true,
        chron:  chronCard?.classList.contains('collapsed') ?? true,
      },
      cyclePool: { excluded: [...loadCycleExcluded()] },
      phasePool: { excluded: loadPhaseExcludedMap() },
      fx,
      strudel:   { code: strudelCode },
      sequencer: { model: seqModel ? { ...seqModel, name: qualemName } : null },
      vocoder:   vocoder.getConfig(),
      // Looper settings only (master/sync/nudge/grid) — the recorded loops are
      // large + session-local (IndexedDB) and never travel in a qualem.
      looper:    looper.getConfig(),
      pausedZen: { paused: core.isPaused(), zen: core.isZen() },
      // Misc settings that aren't a "panel" of their own but are part of the
      // full scene — captured so a recalled qualem reproduces the experience as
      // faithfully as feasible (these were previously settings-only / local).
      misc: {
        reactSmoothing: reactSmoothingValue,
        vizFps:    core.getMaxFps?.(),
        poseFps:   pose.getDetectFps?.(),
        split:     { mode: splitMode, ratio: splitRatio },
        chron:     chron.getConfig?.(),
        recorder:  { captureMode, autoSave: autoSaveRec, autoFullscreen: autoFullscreenRec, autoZen: autoZenRec },
        // Video-quale playlist manifest (URL + camera entries; dropped-file
        // entries restore by name, with bytes travelling only in a .qualem.zip).
        videoPlaylist: (() => { try { return JSON.parse(localStorage.getItem('voidstar.qualia.fx.video.playlist') || 'null'); } catch { return null; } })(),
      },
      // Hardware fingerprint — deviceId only by default; the label is
      // already in localStorage via the picker. Cross-machine matching
      // upgrades inside qualem.pickBestDevice (label fuzzy → groupId →
      // facingMode → first-of-kind).
      devices: {
        mic: getStoredDeviceId('mic') ? { kind: 'audioinput', deviceId: getStoredDeviceId('mic') } : null,
        cam: getStoredDeviceId('cam') ? { kind: 'videoinput', deviceId: getStoredDeviceId('cam') } : null,
      },
    };
  }

  let recallTurn = 0;   // counts the looks asked for, for the one overtaken by the next
  /**
   * Apply a qualem to the live page. Skips fields that are missing or
   * malformed so partial / older qualems still load gracefully. Async
   * because several stages (setActive, setNumPoses, setThresholds) await.
   */
  async function applyQualem(q) {
    if (!q || q.format !== qualem.QUALEM_FORMAT) return;
    const turn = q.activeFxId ? ++recallTurn : recallTurn;

    // 1. Devices — best-effort fingerprint match. We persist whatever we
    // chose so subsequent picker reopens reflect it. A look recalled while this
    // one waits for the browser's answer takes its place.
    for (const kind of ['mic', 'cam']) {
      if (!q.devices?.[kind]) continue;
      const id = await qualem.pickBestDevice(q.devices[kind]);
      if (turn !== recallTurn) return;
      if (id) storeDeviceId(kind, id);
    }

    // 2. Per-fx state → localStorage. core.setActive() picks them up on rebuild.
    // Nothing is awaited between the two: until the rebuild a pattern, a knob
    // or a phone still moves the old look, and every such move saves all of the
    // old look's params again.
    const recallFxId = mesh.get(q.activeFxId)?.id;
    if (q.fx && typeof q.fx === 'object') {
      // A sparse document leaves out what stood at its default: the recalled
      // quale goes back there first, not only to what is written down.
      if (recallFxId) {
        saveFxParams(recallFxId, {});
        saveFxModWeights(recallFxId, {});
      }
      for (const [fxId, body] of Object.entries(q.fx)) {
        // canonQualeId: a qualem saved before a quale was renamed.
        if (body?.params)     saveFxParams(canonQualeId(fxId), body.params);
        if (body?.modweights) saveFxModWeights(canonQualeId(fxId), body.modweights);
      }
    }

    // 3. Active fx — clean rebuild that swallows the new fx params.
    if (recallFxId) {
      runSceneTransition();   // dissolve from the current scene into the recalled one
      try { await core.setActive(recallFxId); }
      catch (e) { console.warn('[qualia] qualem setActive failed:', e); }
      fxSelect.value = recallFxId;
    }

    // 4. Audio
    if (q.audio?.tunables) {
      audio.setTunables(q.audio.tunables);
      audioPanel.setTunables(q.audio.tunables);
      audioPanel.setActivePreset(null);
    }
    if (typeof q.audio?.mode === 'string') {
      try { await setAudioMode(q.audio.mode); } catch {}
    }

    // 5. Pose
    if (q.pose) {
      if (typeof q.pose.smoothing === 'number') {
        poseSmoothingValue = clampSmoothing(q.pose.smoothing);
        pose.setSmoothing(poseSmoothingValue);
        const sm  = document.querySelector('[data-qp="pose-smooth"] input[type=range]');
        const smv = document.querySelector('[data-qp="pose-smooth"] .qp-val');
        if (sm)  sm.value = String(poseSmoothingValue);
        if (smv) smv.textContent = `${Math.round(poseSmoothingValue * 100)}%`;
      }
      if (q.pose.thresholds) {
        try { await pose.setThresholds(q.pose.thresholds); } catch {}
      }
      if (typeof q.pose.lingerMs === 'number') pose.setLingerMs(q.pose.lingerMs);
      // Older qualems predate the scale param — treat a missing value as 1 so
      // recalling one always lands on a known scale instead of inheriting
      // whatever the last scene happened to leave behind.
      pose.setScale(typeof q.pose.scale === 'number' ? q.pose.scale : 1);
      paintPoseScale();
      // Same rule for the position offset: missing → centred.
      pose.setOffsetX(typeof q.pose.offsetX === 'number' ? q.pose.offsetX : 0);
      pose.setOffsetY(typeof q.pose.offsetY === 'number' ? q.pose.offsetY : 0);
      paintPoseOffset();
      if (typeof q.pose.numPoses === 'number') {
        try { await pose.setNumPoses(q.pose.numPoses); } catch {}
        if (posesSelect) posesSelect.value = String(q.pose.numPoses);
      }
      if (typeof q.pose.source === 'string' && poseSelect.value !== q.pose.source) {
        poseSelect.value = q.pose.source;
        poseSelect.dispatchEvent(new Event('change'));
      }
    }

    // 6. Overlay
    if (q.overlay) {
      const overlayKeys = ['skeleton', 'sparks', 'aura', 'hands', 'nightcall', 'ripples', 'crawler', 'duoRings', 'duoStrips'];
      for (const k of overlayKeys) {
        if (typeof q.overlay[k] === 'boolean') overlay.setOption(k, q.overlay[k]);
      }
      if (typeof q.overlay.sparkStyle === 'string') {
        overlay.setSparkStyle(q.overlay.sparkStyle);
        if (sparkStyleSel) sparkStyleSel.value = overlay.getSparkStyle();
      }
      if (q.overlay.mosh) overlay.setMoshConfig(q.overlay.mosh);
      if (q.overlay.edge) overlay.setEdgeConfig(q.overlay.edge);
      if (q.overlay.ascii) { overlay.setAsciiConfig(q.overlay.ascii); syncAsciiCard(); }
      if (q.overlay.crawlerConfig) overlay.setCrawlerConfig(q.overlay.crawlerConfig);
      if (q.overlay.stitch) {
        overlay.setStitchConfig(q.overlay.stitch);
        // Re-sync the two non-slider stitch controls in place.
        if (stitchPaletteBtn) stitchPaletteBtn.textContent = overlay.getStitchConfig().palette;
        if (stitchWordsInput) stitchWordsInput.value = overlay.getStitchConfig().words;
      }
      if (q.overlay.voxel) {
        overlay.setVoxelConfig(q.overlay.voxel);
        for (const sync of voxelSliderSyncs) sync();
      }
      // Repaint button active classes since wireOverlayToggle's listener
      // wasn't the source of these state changes.
      btnSkel?.classList.toggle('active',    !!q.overlay.skeleton);
      btnSparks?.classList.toggle('active',  !!q.overlay.sparks);
      btnAura?.classList.toggle('active',    !!q.overlay.aura);
      btnNightcall?.classList.toggle('active', !!q.overlay.nightcall);
      // Read back the OPTION, not the qualem key: qualems saved before the
      // fingers layer existed carry no `hands` key and leave the option
      // untouched — painting from the missing key would desync the button.
      btnHands?.classList.toggle('active',   overlay.getOption('hands'));
      btnRipples?.classList.toggle('active', !!q.overlay.ripples);
      // Option read-back (older qualems carry no crawler key) + card sync.
      btnCrawler?.classList.toggle('active', overlay.getOption('crawler'));
      syncCrawlerCard();
    }

    // 7. Glitch modes
    if (q.glitch && typeof q.glitch === 'object') {
      for (const g of GLITCH_KEYS) {
        const m = q.glitch[g];
        if (typeof m === 'string' && GLITCH_MODES.includes(m)) {
          glitchModes[g] = m;
          // 'on' shows the overlay; reactive modes start hidden + flip on kick.
          overlay.setOption(g, m === 'on');
        }
      }
      syncPostBtns();
    }

    // 7b. Cam walk — tunables first so a recalled "on" starts with the
    // recalled feel. setCamWalkOn repaints the button + card visibility.
    if (q.camWalk && typeof q.camWalk === 'object') {
      if (q.camWalk.config) camWalk.setConfig(q.camWalk.config);
      if (typeof q.camWalk.on === 'boolean') setCamWalkOn(q.camWalk.on);
    }

    // 7c. Logo mark — same shape as the walk. Config first, then on/off;
    // the card repaints from config via logoCardSyncFns.
    if (q.logoMark && typeof q.logoMark === 'object') {
      if (q.logoMark.config) logoMark.setConfig(q.logoMark.config);
      if (typeof q.logoMark.on === 'boolean') setLogoOn(q.logoMark.on);
      syncLogoSuppression();
      logoCardSyncFns.forEach(fn => fn());
    }

    // 8. Auto-phase / cycle
    if (q.auto) {
      if (typeof q.auto.phaseStyle === 'string') {
        // Retired style values (chapters / alternate / hold) coerce to the
        // default so an old saved qualem never lands on a dead dropdown.
        autoPhaseStyle = AUTO_PHASE_STYLES.includes(q.auto.phaseStyle) ? q.auto.phaseStyle : 'sequential';
        if (phaseStyleSelect) phaseStyleSelect.value = autoPhaseStyle;
      }
      if (typeof q.auto.cycleStyle === 'string') {
        autoCycleStyle = AUTO_CYCLE_STYLES.includes(q.auto.cycleStyle) ? q.auto.cycleStyle : 'sequential';
        if (cycleStyleSelect) cycleStyleSelect.value = autoCycleStyle;
      }
      if (CYCLE_SET_MINUTES.includes(q.auto.cycleSetMin)) {
        autoCycleSetMin = q.auto.cycleSetMin;
        if (cycleSetSelect) cycleSetSelect.value = String(autoCycleSetMin);
      }
      if (typeof q.auto.phaseBeatSync === 'boolean') autoPhaseBeatSync = q.auto.phaseBeatSync;
      if (typeof q.auto.cycleBeatSync === 'boolean') autoCycleBeatSync = q.auto.cycleBeatSync;
      if (typeof q.auto.phaseSeconds === 'number') {
        autoPhaseSeconds = q.auto.phaseSeconds;
        setPhasePeriod(autoPhaseSeconds);
      }
      if (typeof q.auto.cycleSeconds === 'number') {
        autoCycleSeconds = q.auto.cycleSeconds;
        setCyclePeriod(autoCycleSeconds);
      }
    }

    // 9. Camera transform
    if (q.camera) {
      if (typeof q.camera.rotation === 'number') {
        setRotation(q.camera.rotation);
        if (btnCamRotate) {
          btnCamRotate.textContent = `rot ${getRotation()}°`;
          btnCamRotate.classList.toggle('active', getRotation() !== 0);
        }
        syncSplitCameraBox();   // re-fit split camera to the recalled rotation
      }
      if (typeof q.camera.mirror === 'boolean') {
        setMirror(q.camera.mirror);
        btnCamMirror?.classList.toggle('active', getMirror());
      }
      if (typeof q.camera.zoom === 'number') lastZoomValue = q.camera.zoom;
      if (q.camera.videoOffset && typeof q.camera.videoOffset === 'object') {
        videoOffset = {
          dx: +q.camera.videoOffset.dx || 0,
          dy: +q.camera.videoOffset.dy || 0,
        };
        try { applyVideoOffset(); } catch {}
      }
      // Older qualems carry no underOpacity — back to the default (1).
      try { setCamUnderOpacity(typeof q.camera.underOpacity === 'number' ? q.camera.underOpacity : 1, false); } catch {}
      if (typeof q.camera.sizeIdx === 'number') {
        camSizeIdx = q.camera.sizeIdx;
        try { setCamSize(camSizeIdx); } catch {}
      }
    }

    // 10. Card collapse state
    if (q.cards) {
      const cardMap = {
        audio: 'audio-card', pose: 'pose-card', diag: 'diag-card',
        params: 'fx-card', mosh: 'mosh-card', edge: 'edge-card', ascii: 'ascii-card',
        stitch: 'stitch-card', voxel: 'voxel-card',
        walk: 'walk-card', logo: 'logo-card', camera: 'camera-card',
        qualem: 'qualem-card', chron: 'chron-card',
      };
      for (const [key, id] of Object.entries(cardMap)) {
        const el = document.getElementById(id);
        if (el && typeof q.cards[key] === 'boolean') {
          el.classList.toggle('collapsed', q.cards[key]);
        }
      }
    }

    // 11. Cycle-pool + phase-pool exclusions
    if (Array.isArray(q.cyclePool?.excluded)) {
      saveCycleExcluded(new Set(q.cyclePool.excluded));
    }
    if (q.phasePool?.excluded && typeof q.phasePool.excluded === 'object'
        && !Array.isArray(q.phasePool.excluded)) {
      savePhaseExcludedMap(q.phasePool.excluded);
    }

    // 12. Strudel pattern + sequencer model
    if (q.strudel?.code && typeof strudel.patterns.loadCode === 'function') {
      try { strudel.patterns.loadCode(q.strudel.code); } catch (e) { console.warn('[qualia] strudel loadCode failed:', e); }
    }
    if (q.sequencer?.model && typeof sequencer.patterns.applyModel === 'function') {
      try { sequencer.patterns.applyModel(q.sequencer.model); } catch (e) { console.warn('[qualia] sequencer applyModel failed:', e); }
    }

    // 13. Vocoder
    if (q.vocoder && typeof vocoder.setConfig === 'function') {
      try { vocoder.setConfig(q.vocoder); } catch (e) { console.warn('[qualia] vocoder setConfig failed:', e); }
    }

    // 13b. Looper settings (config only; the recorded loops live in IndexedDB
    // and are never carried in a qualem). Restores master / sync / nudge / grid.
    if (q.looper && typeof looper.setConfig === 'function') {
      try { looper.setConfig(q.looper); } catch (e) { console.warn('[qualia] looper setConfig failed:', e); }
    }

    // 14. Pause / zen
    if (q.pausedZen) {
      if (typeof q.pausedZen.paused === 'boolean') setPaused(q.pausedZen.paused);
      if (typeof q.pausedZen.zen    === 'boolean') setZen(q.pausedZen.zen);
    }

    // 14b. Misc settings (reactivity smoothing, FPS caps, split, chron, recorder
    // prefs, video playlist). Each is guarded so partial qualems load cleanly.
    if (q.misc && typeof q.misc === 'object') {
      const mi = q.misc;
      if (typeof mi.reactSmoothing === 'number') {
        reactSmoothingValue = mi.reactSmoothing;
        core.setReactSmoothing(reactSmoothingValue);
        if (reactSmoothInput) reactSmoothInput.value = String(reactSmoothingValue);
        const rv = document.querySelector('[data-qp="react-smooth"] .qp-val');
        if (rv) rv.textContent = `${Math.round(reactSmoothingValue * 100)}%`;
      }
      if (typeof mi.vizFps === 'number')  { try { core.setMaxFps(mi.vizFps); } catch {} }
      if (typeof mi.poseFps === 'number') { try { pose.setDetectFps(mi.poseFps); } catch {} }
      if (mi.split && typeof mi.split === 'object') {
        if (SPLIT_MODES.includes(mi.split.mode)) setSplitMode(mi.split.mode);
        if (typeof mi.split.ratio === 'number') {
          splitRatio = Math.min(SPLIT_MAX, Math.max(SPLIT_MIN, mi.split.ratio));
          try { applySplit(); } catch {}
        }
      }
      if (mi.chron && typeof chron.setConfig === 'function') { try { chron.setConfig(mi.chron); } catch {} }
      if (mi.recorder && typeof mi.recorder === 'object') {
        // 'tab' only sticks where tab capture exists — a qualem exported on
        // desktop shouldn't wedge a phone into the dead getDisplayMedia path.
        // 'obs' travels fine — it needs no platform capability beyond a
        // WebSocket, and the connection settings stay machine-local.
        if (mi.recorder.captureMode === 'viewport' || isObsMode(mi.recorder.captureMode)
            || (mi.recorder.captureMode === 'tab' && tabCaptureSupported)) captureMode = mi.recorder.captureMode;
        if (typeof mi.recorder.autoSave === 'boolean')       autoSaveRec = mi.recorder.autoSave;
        if (typeof mi.recorder.autoFullscreen === 'boolean') autoFullscreenRec = mi.recorder.autoFullscreen;
        if (typeof mi.recorder.autoZen === 'boolean')        autoZenRec = mi.recorder.autoZen;
      }
      if (mi.videoPlaylist) {
        try { localStorage.setItem('voidstar.qualia.fx.video.playlist', JSON.stringify(mi.videoPlaylist)); } catch {}
      }
    }

    // 15. Persist top-level settings shape so a refresh restores the same.
    settings.save();
  }

  /**
   * Silence + wipe the performance engines. A qualem is the whole experience,
   * so "new" has to mean new: the loops, the freeze stack, the pattern in the
   * REPL and the sequencer grid are all state a fresh qualem shouldn't inherit
   * from the last set. `patterns: false` keeps the two pattern engines
   * (the random button replaces them itself).
   */
  function clearPerformanceState({ patterns = true } = {}) {
    try { looper.cancelArming?.(); }  catch (e) { console.warn('[qualia] reset: looper arm:', e); }
    try { looper.stop?.(); }          catch (e) { console.warn('[qualia] reset: looper stop:', e); }
    try { looper.freezeClear?.(); }   catch (e) { console.warn('[qualia] reset: freeze clear:', e); }
    try { looper.clearLoops?.(); }    catch (e) { console.warn('[qualia] reset: loop clear:', e); }
    if (!patterns) return;
    try { strudel.stopPlayback?.(); }        catch (e) { console.warn('[qualia] reset: strudel stop:', e); }
    try { strudel.patterns?.newBlank?.(); }  catch (e) { console.warn('[qualia] reset: strudel blank:', e); }
    try { sequencer.stop?.(); }              catch (e) { console.warn('[qualia] reset: seq stop:', e); }
    try { sequencer.patterns?.newBlank?.(); } catch (e) { console.warn('[qualia] reset: seq blank:', e); }
  }

  /** Reset live state to a clean default qualem — fresh-visitor look. */
  async function applyDefaultQualem() {
    clearPerformanceState();
    // A knob move still waiting to be saved would come back after the wipe.
    flushFxParams();
    // Wipe all per-fx params + modweights so each fx's setActive picks up
    // schema defaults on next activation.
    for (const mod of mesh.list()) {
      try { localStorage.removeItem(`voidstar.qualia.fx.${mod.id}.params`); } catch {}
      try { localStorage.removeItem(`voidstar.qualia.fx.${mod.id}.modweights`); } catch {}
    }
    // Build a "blank" qualem reflecting the defaults the page boots with.
    const blank = {
      format:        qualem.QUALEM_FORMAT,
      schemaVersion: qualem.QUALEM_SCHEMA_VERSION,
      sparse:        true,
      activeFxId:    mesh.ids()[0],
      audio:   { mode: 'off', tunables: AUDIO_PRESETS.default },
      pose:    { source: 'off', smoothing: 0.5, lingerMs: 800, scale: 1, numPoses: 1 },
      overlay: { skeleton: true, sparks: true, sparkStyle: 'dots', aura: true, hands: false, nightcall: false, ripples: true },
      glitch:  { ascii: 'off', mosh: 'off', edge: 'off', stitch: 'off', voxel: 'off' },
      camWalk: { on: false, config: { ...CAM_WALK_DEFAULTS } },
      auto:    { phaseSeconds: 0, phaseStyle: 'sequential', phaseBeatSync: false,
                 cycleSeconds: 0, cycleStyle: 'sequential', cycleSetMin: 45, cycleBeatSync: false },
      camera:  { rotation: 0, mirror: true, zoom: 1.0, videoOffset: { dx: 0, dy: 0 }, sizeIdx: 0 },
      cyclePool: { excluded: [] },
      phasePool: { excluded: {} },
      fx: {},
      pausedZen: { paused: false, zen: false },
    };
    await applyQualem(blank);
  }

  /** Inline-rename row UI (mirrors the strudel patterns list at line ~2164). */
  function renderQualemList() {
    if (!qualemListEl) return;
    const list = qualem.loadList();
    qualemListEl.innerHTML = '';
    if (!list.length) {
      const empty = document.createElement('div');
      empty.className = 'sp-pat-empty';
      empty.textContent = 'no saved qualems yet — hit "save current" to capture this state';
      qualemListEl.appendChild(empty);
      return;
    }
    for (const q of list) {
      const row = document.createElement('div');
      row.className = 'sp-pat-row';

      const metaCol = document.createElement('div');
      metaCol.className = 'sp-pat-meta';
      const nameInput = document.createElement('input');
      nameInput.className = 'sp-pat-name';
      nameInput.value = q.name;
      nameInput.title = 'rename';
      nameInput.addEventListener('change', () => {
        const next = nameInput.value.trim();
        if (next && next !== q.name) {
          // Propagate the rename into the embedded strudel @title and the
          // embedded sequencer model.name so all three stay aligned. Pure
          // qualem.js stays free of patterns.js — the patch lives here.
          const patch = { name: next };
          if (q.strudel?.code) {
            patch.strudel = { ...q.strudel, code: setStrudelMeta(q.strudel.code, 'title', next) };
          }
          if (q.sequencer?.model) {
            patch.sequencer = { ...q.sequencer, model: { ...q.sequencer.model, name: next } };
          }
          qualem.updateInList(q.id, patch);
          renderQualemList();
        }
      });
      const byLine = document.createElement('div');
      byLine.className = 'sp-pat-by';
      const stamp = new Date(q.updatedAt).toLocaleDateString();
      const fxName = mesh.get(q.activeFxId)?.name || q.activeFxId || '—';
      byLine.textContent = `${fxName} · ${stamp}`;
      metaCol.append(nameInput, byLine);

      const actions = document.createElement('div');
      actions.className = 'sp-pat-actions';
      const mkBtn = (label, title, fn) => {
        const b = document.createElement('button');
        b.className = 'ctrl-btn';
        b.textContent = label;
        b.title = title;
        b.addEventListener('click', fn);
        return b;
      };
      actions.append(
        mkBtn('load',     'Recall this qualem into the live state', async () => {
          try { await applyQualem(q); }
          catch (e) { console.error('[qualia] applyQualem failed:', e); alert('Load failed: ' + (e?.message || e)); }
        }),
        mkBtn('clone',    'Duplicate this entry', () => {
          qualem.cloneEntry(q.id);
          renderQualemList();
        }),
        mkBtn('share',    'Copy a self-contained share URL', () => openShare(q)),
        mkBtn('download', 'Download as .qualem.json', () => qualem.downloadQualem(q)),
        mkBtn('delete',   'Remove from list', () => {
          if (confirm(`Delete "${q.name}"?`)) {
            qualem.removeFromList(q.id);
            renderQualemList();
          }
        }),
      );
      row.append(metaCol, actions);
      qualemListEl.appendChild(row);
    }
  }

  // ── Toolbar wiring ────────────────────────────────────────────────────────
  document.getElementById('btn-qualem-save')?.addEventListener('click', () => {
    // No prompt — default to the strudel @title (most user-visible name
    // field) and stamp a timestamp fallback if it's missing. getCurrentTitle
    // also falls back to the persisted buffer when the live editor read
    // fails (e.g. panel never opened this session). Renames live in the
    // qualem panel where each row has an editable name input.
    const finalName = (strudel.patterns.getCurrentTitle?.() || '').trim()
      || `Qualem ${new Date().toLocaleString('sv-SE').slice(0, 16)}`;
    const captured = captureQualem({ name: finalName });
    qualem.addToList(captured, captured.name);
    renderQualemList();
  });
  document.getElementById('btn-qualem-new')?.addEventListener('click', async () => {
    if (!confirm('Reset live state to clean defaults? Loops, the freeze stack and both patterns are cleared. Saved qualems are kept.')) return;
    try { await applyDefaultQualem(); }
    catch (e) { console.error('[qualia] applyDefaultQualem failed:', e); }
  });
  // Random rolls only the audio patterns, on purpose: visuals stay put so the
  // user can A/B beats against a chosen quale. Mirrors the Strudel +
  // sequencer "random" buttons but with both engines rolled at once. Loops and
  // the freeze stack go too — they were played to the OLD patterns, so leaving
  // them under a fresh roll is never what the button means.
  document.getElementById('btn-qualem-random')?.addEventListener('click', () => {
    clearPerformanceState({ patterns: false });
    try { strudel.patterns.random(); } catch (e) { console.warn('[qualia] strudel random:', e); }
    try { sequencer.patterns.random(); } catch (e) { console.warn('[qualia] sequencer random:', e); }
  });
  document.getElementById('btn-qualem-import')?.addEventListener('click', () => {
    qualemFileInput?.click();
  });
  qualemFileInput?.addEventListener('change', async () => {
    const f = qualemFileInput.files?.[0];
    if (!f) return;
    qualemFileInput.value = ''; // allow same file twice in a row
    try {
      const q = await qualem.readFileAsQualem(f);
      // Imported qualems land in the library so they survive a reload.
      const entry = qualem.addToList(q, q.name);
      renderQualemList();
      if (confirm(`Imported "${entry.name}". Load it now?`)) {
        await applyQualem(entry);
      }
    } catch (e) {
      console.error('[qualia] qualem import failed:', e);
      alert('Import failed: ' + (e?.message || e));
    }
  });
  document.getElementById('btn-qualem-share-current')?.addEventListener('click', () => {
    openShare(captureQualem({}));
  });

  // ── Per-panel save/load ────────────────────────────────────────────────────
  // Each panel owns a slice of the qualem (a set of top-level keys). Saving a
  // section writes just those keys to a .qualem.json; loading one applies ONLY
  // those keys (applyQualem already tolerates partial documents), so importing a
  // rig file into the rig panel ignores everything else in it.
  const QUALEM_SECTIONS = {
    rig:       { label: 'rig',       keys: ['looper'] },
    fx:        { label: 'params (fx)', keys: ['fx', 'activeFxId'] },
    overlay:   { label: 'overlay',   keys: ['overlay', 'glitch', 'camWalk'] },
    camWalk:   { label: 'cam walk',  keys: ['camWalk'] },   // walk-card chip; also inside 'overlay'
    audio:     { label: 'audio',     keys: ['audio'] },
    pose:      { label: 'pose',      keys: ['pose'] },
    camera:    { label: 'camera',    keys: ['camera'] },
    sequencer: { label: 'sequencer', keys: ['sequencer'] },
    strudel:   { label: 'strudel',   keys: ['strudel'] },
    vocoder:   { label: 'vocoder',   keys: ['vocoder'] },
    auto:      { label: 'auto-phase/cycle', keys: ['auto', 'cyclePool', 'phasePool'] },
  };
  const safeFile = (s) => (String(s || '').replace(/[^\w.-]+/g, '_').slice(0, 50) || 'qualem');
  function pickQualemSection(q, keys) {
    const out = { format: qualem.QUALEM_FORMAT, schemaVersion: qualem.QUALEM_SCHEMA_VERSION, partial: true };
    for (const k of keys) if (q && k in q) out[k] = q[k];
    return out;
  }
  function downloadBlob(blob, filename) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = filename;
    document.body.appendChild(a); a.click();
    setTimeout(() => { URL.revokeObjectURL(url); a.remove(); }, 200);
  }
  function saveSection(key) {
    const sec = QUALEM_SECTIONS[key]; if (!sec) return;
    const full = captureQualem({});
    const part = pickQualemSection(full, sec.keys);
    part.name = `${full.name} · ${key}`;
    qualem.downloadQualem(part, `${safeFile(full.name)}.${key}`);
  }
  async function loadSectionFromFile(key, file) {
    const sec = QUALEM_SECTIONS[key]; if (!sec || !file) return;
    try {
      const q = await qualem.readFileAsQualem(file);
      await applyQualem(pickQualemSection(q, sec.keys));
    } catch (e) {
      console.error('[qualia] section load failed:', e);
      alert('Load failed: ' + (e?.message || e));
    }
  }

  // Shared file input for all per-panel loads; remembers which section asked.
  const qualemSectionInput = document.getElementById('qualem-section-input');
  let _sectionLoadTarget = 'rig';
  function triggerSectionLoad(key) { _sectionLoadTarget = key; qualemSectionInput?.click(); }
  qualemSectionInput?.addEventListener('change', async () => {
    const f = qualemSectionInput.files?.[0];
    qualemSectionInput.value = '';
    if (f) await loadSectionFromFile(_sectionLoadTarget, f);
  });

  // Central picker in the qualem card (covers every section uniformly).
  const qualemSectionSel = document.getElementById('qualem-section');
  if (qualemSectionSel) {
    for (const [key, sec] of Object.entries(QUALEM_SECTIONS)) {
      const o = document.createElement('option'); o.value = key; o.textContent = sec.label; qualemSectionSel.append(o);
    }
  }
  document.getElementById('btn-qualem-section-save')?.addEventListener('click', () => {
    if (qualemSectionSel?.value) saveSection(qualemSectionSel.value);
  });
  document.getElementById('btn-qualem-section-load')?.addEventListener('click', () => {
    if (qualemSectionSel?.value) triggerSectionLoad(qualemSectionSel.value);
  });

  // Inline save/load chips injected into each panel's own header, so a panel can
  // be saved/loaded in place (the central picker also covers everything).
  function makeIOChip(key) {
    const span = document.createElement('span');
    span.className = 'panel-io';
    const mk = (txt, title, fn) => {
      const b = document.createElement('button');
      b.type = 'button'; b.className = 'ctrl-btn panel-io-btn';
      b.textContent = txt; b.title = title;
      // Run the action, then collapse the chip back to its single glyph.
      b.addEventListener('click', (e) => { e.preventDefault(); e.stopPropagation(); fn(); span.classList.remove('open'); });
      return b;
    };
    // Collapsed: one quiet glyph. Click expands to reveal save (⤓) / load (⤒).
    const toggle = document.createElement('button');
    toggle.type = 'button'; toggle.className = 'ctrl-btn panel-io-btn panel-io-toggle';
    toggle.textContent = '⇅';
    toggle.title = `Save / load the ${QUALEM_SECTIONS[key].label} settings`;
    toggle.setAttribute('aria-expanded', 'false');
    toggle.addEventListener('click', (e) => {
      e.preventDefault(); e.stopPropagation();
      const open = span.classList.toggle('open');
      toggle.setAttribute('aria-expanded', open ? 'true' : 'false');
    });
    const actions = document.createElement('span');
    actions.className = 'panel-io-actions';
    actions.setAttribute('role', 'menu');
    actions.append(
      mk('⤓ save', `Save just the ${QUALEM_SECTIONS[key].label} settings to a file`, () => saveSection(key)),
      mk('⤒ load', `Load just the ${QUALEM_SECTIONS[key].label} settings from a .qualem file`, () => triggerSectionLoad(key)),
    );
    span.append(toggle, actions);
    return span;
  }
  function injectPanelIO() {
    // section → { head element, insertBefore? }. qp-card heads insert before the
    // trailing chevron; panel headers append (or insert before the × close).
    const targets = [
      // Panels with a ghost toggle keep the corner order [io] ◌ × — the chip
      // inserts before ◌ so ghost stays glued to the close button.
      { key: 'rig',       head: document.getElementById('looper-header'),       before: document.getElementById('btn-rig-ghost') || document.getElementById('btn-looper-close') },
      { key: 'fx',        head: document.querySelector('#fx-card .qp-head') },
      { key: 'audio',     head: document.querySelector('#audio-card .qp-head') },
      { key: 'pose',      head: document.querySelector('#pose-card .qp-head') },
      { key: 'camera',    head: document.querySelector('#camera-card .qp-head') },
      { key: 'camWalk',   head: document.querySelector('#walk-card .qp-head') },
      // `before` the close × so the chip sits just left of it and × stays flush
      // right, consistent across every panel.
      { key: 'sequencer', head: document.getElementById('sequencer-header'), before: document.getElementById('btn-sequencer-ghost') || document.getElementById('btn-sequencer-close') },
      { key: 'strudel',   head: document.getElementById('strudel-header'),   before: document.getElementById('btn-strudel-ghost') || document.getElementById('btn-strudel-close') },
      { key: 'vocoder',   head: document.getElementById('vocoder-header'),   before: document.getElementById('btn-vocoder-ghost') || document.getElementById('btn-vocoder-close') },
    ];
    for (const t of targets) {
      if (!t.head || t.head.querySelector('.panel-io')) continue;
      const chip = makeIOChip(t.key);
      const before = t.before || (t.head.classList.contains('qp-head') ? t.head.lastElementChild : null);
      if (before) t.head.insertBefore(chip, before); else t.head.append(chip);
    }
  }
  injectPanelIO();
  // Collapse any open save/load chip when you click away from it.
  document.addEventListener('pointerdown', (e) => {
    for (const io of document.querySelectorAll('.panel-io.open')) {
      if (!io.contains(e.target)) io.classList.remove('open');
    }
  }, true);

  // ── Per-panel ghost (◌) + global clear-glass ──────────────────────────────
  // Each floating panel's ◌ toggles a chrome-free ".ghost" layer so it floats
  // clear over the visuals. Strudel + rig wire their own (in their modules);
  // this covers the panels wired here — deck · seq · vox · mixer. Persisted.
  function wirePanelGhost(panelId, btnId, key) {
    const panel = document.getElementById(panelId);
    const btn = document.getElementById(btnId);
    if (!panel || !btn) return;
    const apply = (on) => {
      panel.classList.toggle('ghost', on);
      btn.classList.toggle('active', on);
      btn.setAttribute('aria-pressed', on ? 'true' : 'false');
      btn.title = on
        ? 'Ghosted — click to bring the panel chrome back'
        : 'Ghost the panel — drop the chrome so it floats clear over the visuals';
    };
    let on = getBool(key, false);
    apply(on);
    btn.addEventListener('click', () => { on = !on; setBool(key, on); apply(on); });
  }
  wirePanelGhost('deck-panel',      'btn-deck-ghost',      'voidstar.qualia.deck.ghost');
  wirePanelGhost('sequencer-panel', 'btn-sequencer-ghost', 'voidstar.qualia.sequencer.ghost');
  wirePanelGhost('vocoder-panel',   'btn-vocoder-ghost',   'voidstar.qualia.vocoder.ghost');
  wirePanelGhost('mixer-panel',     'btn-mixer-ghost',     'voidstar.qualia.mixer.ghost');

  // Global "clear glass" (the topbar ◌ by zen): body.clear-glass ghosts EVERY
  // panel at once — near-zero chrome so a phone stops losing the stage under a
  // stack of opaque panels. Independent of and layered over the per-panel ◌
  // (toggling it off restores each panel's own ghost state). Persisted.
  {
    const CLEAR_GLASS_KEY = 'voidstar.qualia.clearGlass';
    const btnClear = document.getElementById('btn-clear-glass');
    const applyClearGlass = (on) => {
      document.body.classList.toggle('clear-glass', on);
      if (btnClear) {
        btnClear.classList.toggle('active', on);
        btnClear.setAttribute('aria-pressed', on ? 'true' : 'false');
      }
    };
    let clearGlass = getBool(CLEAR_GLASS_KEY, false);
    applyClearGlass(clearGlass);
    btnClear?.addEventListener('click', () => {
      clearGlass = !clearGlass;
      setBool(CLEAR_GLASS_KEY, clearGlass);
      applyClearGlass(clearGlass);
    });
  }

  // ── Click-to-front for the floating panels ─────────────────────────────────
  // The panels all share z-index:18, so overlap ties break by DOM order and
  // feel "stuck". Raise whichever panel you touch (or open) to the top of the
  // band (19) and drop the rest back to the CSS default — classic window focus,
  // kept just under the topbar (20) so nothing covers the chrome.
  const FLOAT_PANELS = ['strudel-panel', 'sequencer-panel', 'vocoder-panel', 'mixer-panel', 'looper-panel', 'deck-panel'];
  const FLOAT_SEL = FLOAT_PANELS.map((id) => '#' + id).join(',');
  // The bottom HUD (tab bar + popped-out cards) is NOT part of this band: it
  // sits at z20 in CSS so it always stacks above every floating editor — a
  // panel dragged low can never bury the cards or the tab bar.
  function bringPanelToFront(panel) {
    if (!panel) return;
    for (const id of FLOAT_PANELS) {
      const el = document.getElementById(id);
      if (el) el.style.zIndex = (el === panel) ? '19' : '';   // '' → CSS default (18)
    }
  }
  // Capture phase so it lands before each panel's own drag handler.
  document.addEventListener('pointerdown', (e) => {
    const panel = e.target?.closest?.(FLOAT_SEL);
    if (panel) bringPanelToFront(panel);
  }, true);
  // Opening a panel from its topbar button also raises it (covers "close, reopen
  // → on top" without needing a click inside). rAF runs after the toggle handler.
  const PANEL_TOGGLE_BTNS = {
    'btn-strudel': 'strudel-panel', 'btn-sequencer': 'sequencer-panel',
    'btn-vocoder': 'vocoder-panel', 'btn-mixer': 'mixer-panel', 'btn-looper': 'looper-panel',
    'btn-deck': 'deck-panel',
  };
  for (const [btnId, panelId] of Object.entries(PANEL_TOGGLE_BTNS)) {
    document.getElementById(btnId)?.addEventListener('click', () => {
      requestAnimationFrame(() => {
        const el = document.getElementById(panelId);
        if (el && el.style.display !== 'none') bringPanelToFront(el);
      });
    });
  }

  // ── .qualem.zip bundle (qualem JSON + loop WAVs + cab/amp + video) ──────────
  // Build the bundle as an in-memory { blob, name } — shared by the file
  // download (exportBundle) and the Drive upload (below), so both pack the
  // identical payload.
  async function buildBundle() {
    const q = captureQualem({ full: true });
    const assets = (typeof looper.collectAssets === 'function') ? await looper.collectAssets() : { loops: [], cabs: [], amps: [] };
    const files = [{ name: 'qualem.json', data: JSON.stringify(q, null, 2) }];
    const manifest = { schema: 1, loops: [], cabs: [], amps: [], video: [] };
    let li = 0;
    for (const l of (assets.loops || [])) {
      const fn = `loops/${safeFile(l.id) || ('loop' + (li++))}.wav`;
      files.push({ name: fn, data: encodeWav(l.channels, l.sampleRate) });
      manifest.loops.push({ id: l.id, name: l.name, file: fn, sampleRate: l.sampleRate, meta: l.meta });
    }
    for (const c of (assets.cabs || [])) {
      const fn = `cab/${safeFile(c.name) || safeFile(c.id)}.wav`;
      files.push({ name: fn, data: c.bytes });
      manifest.cabs.push({ id: c.id, name: c.name, file: fn });
    }
    for (const a of (assets.amps || [])) {
      const fn = `amp/${safeFile(a.name) || safeFile(a.id)}.json`;
      files.push({ name: fn, data: JSON.stringify(a.model) });
      manifest.amps.push({ id: a.id, name: a.name, file: fn });
    }
    try {
      const vids = (typeof globalThis.__qualiaVideoFiles === 'function') ? (await globalThis.__qualiaVideoFiles()) : null;
      for (const v of (vids || [])) {
        if (!v?.bytes) continue;
        const fn = `video/${safeFile(v.name)}`;
        files.push({ name: fn, data: v.bytes });
        manifest.video.push({ name: v.name, file: fn });
      }
    } catch (e) { console.warn('[qualia] video bundling skipped:', e); }
    files.push({ name: 'assets.json', data: JSON.stringify(manifest) });
    return { blob: zipStore(files), name: `${safeFile(q.name)}.qualem.zip`, q };
  }
  async function exportBundle() {
    try {
      const { blob, name } = await buildBundle();
      downloadBlob(blob, name);
    } catch (e) { console.error('[qualia] bundle export failed:', e); alert('Export failed: ' + (e?.message || e)); }
  }
  async function importBundle(file) {
    if (!file) return;
    let map;
    try { map = unzip(await file.arrayBuffer()); }
    catch (e) { console.error('[qualia] unzip failed:', e); alert('Not a readable .qualem.zip'); return; }
    const qbytes = map.get('qualem.json');
    if (!qbytes) { alert('Bundle has no qualem.json'); return; }
    let q;
    try { q = JSON.parse(new TextDecoder().decode(qbytes)); }
    catch (e) { alert('Bundle qualem.json is corrupt'); return; }
    let man = { loops: [], cabs: [], amps: [] };
    const mbytes = map.get('assets.json');
    if (mbytes) { try { man = JSON.parse(new TextDecoder().decode(mbytes)); } catch {} }
    const assets = { loops: [], cabs: [], amps: [] };
    for (const l of (man.loops || [])) {
      const wav = map.get(l.file); if (!wav) continue;
      const dec = decodeWav(wav); if (!dec) continue;
      assets.loops.push({ id: l.id, name: l.name, sampleRate: dec.sampleRate, channels: dec.channels, meta: l.meta });
    }
    for (const c of (man.cabs || [])) { const b = map.get(c.file); if (b) assets.cabs.push({ id: c.id, name: c.name, bytes: b.slice() }); }
    for (const a of (man.amps || [])) {
      const j = map.get(a.file); if (!j) continue;
      try { assets.amps.push({ id: a.id, name: a.name, model: JSON.parse(new TextDecoder().decode(j)) }); } catch {}
    }
    try {
      if (typeof looper.installAssets === 'function') await looper.installAssets(assets);
    } catch (e) { console.warn('[qualia] installAssets failed:', e); }
    const entry = qualem.addToList(q, q.name);
    renderQualemList();
    if (confirm(`Imported bundle "${entry.name}" (${assets.loops.length} loop(s), ${assets.cabs.length} cab, ${assets.amps.length} amp). Load it now?`)) {
      try { await applyQualem(entry); } catch (e) { console.error('[qualia] applyQualem failed:', e); alert('Load failed: ' + (e?.message || e)); }
    }
  }
  document.getElementById('btn-qualem-bundle')?.addEventListener('click', () => { exportBundle(); });
  const qualemZipInput = document.getElementById('qualem-zip-input');
  document.getElementById('btn-qualem-bundle-import')?.addEventListener('click', () => { qualemZipInput?.click(); });
  qualemZipInput?.addEventListener('change', async () => {
    const f = qualemZipInput.files?.[0];
    qualemZipInput.value = '';
    if (f) await importBundle(f);
  });

  // ── Google Drive sync ──────────────────────────────────────────────────────
  // Log in with Google Drive and push/pull the whole qualia world under a
  // `voidstar_qualia` folder (each sub-component in its own subfolder). See
  // src/lib/qualia/gdrive.js for the auth + folder mechanics; this block just
  // wires the qualem-card UI to it (full qualems, per-panel sections, .zip
  // bundles, and — via the browse modal + a video-fx bridge — clip files).
  (function wireDrive() {
    const driveRow    = document.getElementById('qualem-drive-row');
    if (!driveRow) return;
    const connectBtn  = document.getElementById('btn-qualem-drive-connect');
    const driveSaveBtn= document.getElementById('btn-qualem-drive-save');
    const driveBundleBtn = document.getElementById('btn-qualem-drive-bundle');
    const browseBtn   = document.getElementById('btn-qualem-drive-browse');
    const signoutBtn  = document.getElementById('btn-qualem-drive-signout');
    const statusEl    = document.getElementById('qualem-drive-status');
    const sectionDriveBtn = document.getElementById('btn-qualem-section-drive');

    const modal       = document.getElementById('qualem-drive');
    const backdrop    = document.getElementById('qualem-drive-backdrop');
    const foldersEl   = document.getElementById('qualem-drive-folders');
    const dListEl     = document.getElementById('qualem-drive-list');
    const modalStat   = document.getElementById('qualem-drive-modal-status');

    const STATE_LABEL = { idle: 'not connected', connecting: 'connecting…', connected: 'connected', busy: 'working…', error: 'error' };

    function reflectDrive(state) {
      const connected = gdrive.isConnected();
      if (statusEl) {
        statusEl.dataset.state = state;
        statusEl.textContent = connected || state === 'connecting' || state === 'busy'
          ? (STATE_LABEL[state] || '')
          : (gdrive.needsReconnect() ? 'token expired' : '');
      }
      if (connectBtn) {
        connectBtn.style.display = connected ? 'none' : '';
        connectBtn.textContent = gdrive.needsReconnect() ? 'reconnect drive' : 'connect drive';
      }
      for (const b of [driveSaveBtn, driveBundleBtn, browseBtn, signoutBtn]) {
        if (b) b.style.display = connected ? '' : 'none';
      }
      if (sectionDriveBtn) sectionDriveBtn.style.display = connected ? '' : 'none';
    }
    gdrive.onState(reflectDrive);

    // Diagnostics: a read-only troubleshooter injected into the Drive modal so a
    // performer can inspect Drive/sync state on demand. Nothing here writes to
    // Drive or runs on its own — safe to open mid-session. Lazy-mounted.
    if (modal && !document.getElementById('qualem-drive-diag')) {
      const diag = document.createElement('details');
      diag.id = 'qualem-drive-diag';
      diag.style.marginTop = '0.75rem';
      const sum = document.createElement('summary');
      sum.textContent = 'diagnostics';
      sum.style.cursor = 'pointer';
      diag.appendChild(sum);
      const diagBody = document.createElement('div');
      diag.appendChild(diagBody);
      diag.addEventListener('toggle', async () => {
        if (!diag.open || diag._mounted) return;
        diag._mounted = true;
        const { mountDiagPanel } = await import('./gdrive-diag.js');
        mountDiagPanel(diagBody, (live) => gdrive.gatherDiagnostics({ live }));
      });
      modal.appendChild(diag);
    }

    connectBtn?.addEventListener('click', async () => {
      try { await gdrive.ensureAccess(); }
      catch (e) { console.warn('[qualia] drive connect failed:', e); alert('Drive connect failed: ' + (e?.message || e)); }
    });
    signoutBtn?.addEventListener('click', () => { gdrive.signOut(); });

    // Save the current live state as a full qualem into voidstar_qualia/qualems.
    // captureQualem is synchronous, so gdrive.saveJson (whose first await is the
    // in-gesture token request) still opens the OAuth popup inside the click.
    driveSaveBtn?.addEventListener('click', async () => {
      const q = captureQualem({});
      const name = gdrive.safeName(q.name, 'qualem') + '.qualem.json';
      if (statusEl) statusEl.textContent = 'saving…';
      try { await gdrive.saveJson('qualems', name, q); if (statusEl) statusEl.textContent = 'saved ✓'; }
      catch (e) { console.error('[qualia] drive qualem save failed:', e); alert('Save to Drive failed: ' + (e?.message || e)); }
    });

    // Upload a full .qualem.zip bundle. buildBundle() awaits (looper assets,
    // video files) BEFORE any upload, so the token must be acquired FIRST,
    // inside the gesture — otherwise the popup is blocked on mobile.
    driveBundleBtn?.addEventListener('click', async () => {
      try { await gdrive.ensureAccess(); }
      catch (e) { alert('Drive connect failed: ' + (e?.message || e)); return; }
      if (statusEl) statusEl.textContent = 'bundling…';
      try {
        const { blob, name } = await buildBundle();
        if (statusEl) statusEl.textContent = 'uploading…';
        await gdrive.saveBlob('bundles', gdrive.safeName(name, 'bundle.qualem.zip'), blob, 'application/zip');
        if (statusEl) statusEl.textContent = 'saved ✓';
      } catch (e) { console.error('[qualia] drive bundle save failed:', e); alert('Bundle upload failed: ' + (e?.message || e)); }
    });

    // Save just one panel's section into its own Drive subfolder.
    sectionDriveBtn?.addEventListener('click', async () => {
      const key = document.getElementById('qualem-section')?.value;
      const sec = key && QUALEM_SECTIONS[key];
      if (!sec) return;
      const full = captureQualem({});
      const part = pickQualemSection(full, sec.keys);
      part.name = `${full.name} · ${key}`;
      const name = `${safeFile(full.name)}.${key}.qualem.json`;
      if (statusEl) statusEl.textContent = 'saving…';
      try { await gdrive.saveJson(key, name, part); if (statusEl) statusEl.textContent = 'saved ✓'; }
      catch (e) { console.error('[qualia] drive section save failed:', e); alert('Save to Drive failed: ' + (e?.message || e)); }
    });

    // ── Browse modal ──────────────────────────────────────────────────────
    let _driveFolders = {};   // { sub: count }
    let _driveSel = 'qualems';

    function closeDrive() {
      if (modal) modal.style.display = 'none';
      if (backdrop) backdrop.style.display = 'none';
    }
    document.getElementById('qualem-drive-close')?.addEventListener('click', closeDrive);
    backdrop?.addEventListener('click', closeDrive);

    async function openDrive() {
      if (!modal) return;
      backdrop.style.display = '';
      modal.style.display = '';
      if (modalStat) modalStat.textContent = 'loading…';
      dListEl.innerHTML = '';
      foldersEl.innerHTML = '';
      try {
        _driveFolders = await gdrive.listPopulatedSubfolders();
      } catch (e) {
        if (modalStat) modalStat.textContent = 'failed: ' + (e?.message || e);
        return;
      }
      const names = Object.keys(_driveFolders);
      if (!names.length) {
        if (modalStat) modalStat.textContent = 'nothing saved to Drive yet — use "save to drive" first.';
        return;
      }
      if (!_driveFolders[_driveSel]) _driveSel = names[0];
      renderFolderChips(names);
      await renderFolderFiles(_driveSel);
    }
    document.getElementById('qualem-drive-refresh')?.addEventListener('click', () => openDrive());
    browseBtn?.addEventListener('click', openDrive);

    function renderFolderChips(names) {
      foldersEl.innerHTML = '';
      for (const n of names) {
        const chip = document.createElement('button');
        chip.type = 'button';
        chip.className = 'qualem-drive-folder' + (n === _driveSel ? ' active' : '');
        chip.textContent = `${n} (${_driveFolders[n]})`;
        chip.addEventListener('click', async () => { _driveSel = n; renderFolderChips(names); await renderFolderFiles(n); });
        foldersEl.appendChild(chip);
      }
    }

    async function renderFolderFiles(sub) {
      dListEl.innerHTML = '';
      if (modalStat) modalStat.textContent = 'loading…';
      let files;
      try { files = await gdrive.listFiles(sub); }
      catch (e) { if (modalStat) modalStat.textContent = 'failed: ' + (e?.message || e); return; }
      if (modalStat) modalStat.textContent = files.length ? '' : '— empty —';
      for (const f of files) {
        const row = document.createElement('div');
        row.className = 'qualem-drive-item';
        const nm = document.createElement('span');
        nm.className = 'qd-name';
        nm.textContent = f.name;
        nm.title = f.name;
        row.appendChild(nm);
        const loadBtn = document.createElement('button');
        loadBtn.type = 'button'; loadBtn.className = 'ctrl-btn';
        loadBtn.textContent = 'load';
        loadBtn.addEventListener('click', () => loadDriveFile(sub, f));
        row.appendChild(loadBtn);
        dListEl.appendChild(row);
      }
    }

    async function loadDriveFile(sub, f) {
      if (modalStat) modalStat.textContent = `loading ${f.name}…`;
      try {
        if (sub === 'bundles') {
          const blob = await gdrive.readBlob(f.id);
          closeDrive();
          await importBundle(new File([blob], f.name, { type: 'application/zip' }));
          return;
        }
        if (sub === 'video') {
          const blob = await gdrive.readBlob(f.id);
          if (typeof globalThis.__qualiaVideoAddBlob === 'function') {
            await globalThis.__qualiaVideoAddBlob(f.name, blob);
            if (modalStat) modalStat.textContent = `added ${f.name} to the video quale`;
          } else {
            if (modalStat) modalStat.textContent = 'switch to the Video quale first, then load the clip';
          }
          return;
        }
        if (sub === 'fragments') {
          // A Shade fragment (pasted shader code + its knobs). Kept in the
          // library, never run from here: the performer picks it in Shade.
          const name = await addFragmentToLibrary(await gdrive.readJson(f.id));
          if (modalStat) modalStat.textContent = name
            ? `added "${name}" to the Shade library — pick it there to run it`
            : `${f.name} is not a fragment`;
          return;
        }
        const q = await gdrive.readJson(f.id);
        if (sub === 'qualems') {
          const entry = qualem.addToList(q, q.name);
          renderQualemList();
          await applyQualem(entry);
          if (modalStat) modalStat.textContent = `loaded ${f.name}`;
        } else if (QUALEM_SECTIONS[sub]) {
          await applyQualem(pickQualemSection(q, QUALEM_SECTIONS[sub].keys));
          if (modalStat) modalStat.textContent = `applied ${sub} section`;
        } else {
          // Unknown subfolder — treat as a whole/partial qualem.
          await applyQualem(q);
          if (modalStat) modalStat.textContent = `applied ${f.name}`;
        }
      } catch (e) {
        console.error('[qualia] drive load failed:', e);
        if (modalStat) modalStat.textContent = 'load failed: ' + (e?.message || e);
      }
    }

    reflectDrive(gdrive.getState());
  })();

  // ── Share popover ────────────────────────────────────────────────────────
  async function openShare(q) {
    if (!qualemShare) return;
    if (qualemShareStat) qualemShareStat.textContent = 'building URL…';
    qualemShareUrl.value = '';
    qualemShareBack.style.display = '';
    qualemShare.style.display = '';
    try {
      const url = await qualem.buildShareUrl(q);
      qualemShareUrl.value = url;
      qualemShareUrl.select();
      if (qualemShareStat) qualemShareStat.textContent = `${(url.length / 1024).toFixed(1)} KB`;
    } catch (e) {
      console.error('[qualia] buildShareUrl failed:', e);
      if (qualemShareStat) qualemShareStat.textContent = 'failed: ' + (e?.message || e);
    }
  }
  function closeShare() {
    if (!qualemShare) return;
    qualemShare.style.display = 'none';
    qualemShareBack.style.display = 'none';
    if (qualemShareStat) qualemShareStat.textContent = '';
  }
  qualemShareClose?.addEventListener('click', closeShare);
  qualemShareBack?.addEventListener('click', closeShare);
  qualemShareCopy?.addEventListener('click', async () => {
    const url = qualemShareUrl?.value;
    if (!url) return;
    try {
      await navigator.clipboard.writeText(url);
      if (qualemShareStat) qualemShareStat.textContent = 'copied';
    } catch {
      // Fallback: manual select for "copy" via keyboard.
      qualemShareUrl?.select();
      if (qualemShareStat) qualemShareStat.textContent = 'press ⌘/Ctrl+C';
    }
  });
  qualemShareOpen?.addEventListener('click', () => {
    const url = qualemShareUrl?.value;
    if (!url) return;
    window.open(url, '_blank', 'noopener');
  });

  // ── URL hash boot — auto-apply `#q=<encoded>` after boot settles ────────
  // Strudel uses the same UX. We decode synchronously and stash the qualem
  // on a closure variable; boot() applies it as its very last step so we
  // don't race against boot's own setActive(initialFx). The hash is cleared
  // via history.replaceState immediately so a subsequent reload uses the
  // user's saved settings instead of re-applying the qualem every refresh.
  let pendingUrlQualem = null;
  (async () => {
    try {
      const m = location.hash.match(/^#q=(.+)$/);
      if (!m) return;
      pendingUrlQualem = await qualem.decodeFromUrl(m[1]);
      history.replaceState(null, '', location.pathname + location.search);
    } catch (e) {
      console.warn('[qualia] qualem URL decode failed:', e);
    }
  })();
  // Picked up by boot() after its initial setActive — keeps the qualem's
  // activeFxId choice from racing with the page's normal startup.
  async function applyPendingUrlQualem() {
    if (!pendingUrlQualem) return;
    const q = pendingUrlQualem;
    pendingUrlQualem = null;
    try { await applyQualem(q); }
    catch (e) { console.error('[qualia] qualem URL apply failed:', e); }
  }

  // First paint of the list once everything else is wired.
  renderQualemList();

  // ── Keyboard shortcuts ────────────────────────────────────────────────────
  // Input types that are NOT text entry — focusing one of these must not disarm
  // the hotkeys/knob keys (a range slider, checkbox or button is exactly the kind
  // of control the rig panel is built from, and the knob keys exist to drive it).
  const NON_TEXT_INPUT_TYPES = new Set([
    'range', 'checkbox', 'radio', 'button', 'submit', 'reset', 'file', 'color',
  ]);
  // Knob keys matched by PHYSICAL key (e.code), not character (e.key). A DOIO/
  // macro-pad encoder mapped to the Comma key always reports code 'Comma' no
  // matter what character the OS layout / NumLock / IME resolves it to — so the
  // big knob's CCW detent nudges down even when its char isn't a literal ','.
  // Numpad twins are included because some keymaps send the numpad variants.
  // The same knobs by character, for pads that send no e.code (see the keydown
  // switch). These are the only hotkeys allowed to auto-repeat.
  const KNOB_KEYS = new Set(['[', ']', '-', '=', ',', '.']);
  const KNOB_BY_CODE = {
    BracketLeft:    () => looper.nudgeStripParam?.('delay', 'mix', -0.05),
    BracketRight:   () => looper.nudgeStripParam?.('delay', 'mix', +0.05),
    Minus:          () => looper.nudgeStripParam?.('reverb', 'mix', -0.05),
    NumpadSubtract: () => looper.nudgeStripParam?.('reverb', 'mix', -0.05),
    Equal:          () => looper.nudgeStripParam?.('reverb', 'mix', +0.05),
    NumpadAdd:      () => looper.nudgeStripParam?.('reverb', 'mix', +0.05),
    Comma:          () => looper.nudgeRigLevel?.(-0.05),
    NumpadComma:    () => looper.nudgeRigLevel?.(-0.05),
    Period:         () => looper.nudgeRigLevel?.(+0.05),
    NumpadDecimal:  () => looper.nudgeRigLevel?.(+0.05),
  };

  // ── Shared controller action surface (keystrokes + MIDI) ─────────────────
  // The DOIO's buttons dispatch through this one map so both input paths drive
  // identical behavior with no drift: the default Keychron-Launcher keymap
  // (plain keystrokes, in the switch below) AND a pad reflashed to send MIDI
  // notes (handler further down). MIDI matters for lid-shut / screen-off use —
  // note messages reach a backgrounded or occluded window (keystrokes only
  // reach the focused one) and, unlike HID keystrokes, don't wake a sleeping
  // macOS display. The note→action numbers are documented in the keymap doc.
  function qualeStep(dir) {
    const ids = mesh.ids();
    if (!ids.length) return;
    echo.log(dir < 0 ? 'qualia.prevQuale()' : 'qualia.nextQuale()');
    const i = ids.indexOf(core.activeId() || ids[0]);
    const j = dir < 0 ? (i - 1 + ids.length) % ids.length : (i + 1) % ids.length;
    quantizedSceneChange(() => {
      runSceneTransition();
      core.setActive(ids[j]).catch(err => console.error('[qualia] setActive failed:', err));
    });
  }
  const padActions = {
    tuner:        () => looper.showTuner?.(),   // opens the rig first if it's hidden
    earth:        () => looper.toggleStripStage?.('earth'),
    metal:        () => looper.toggleStripStage?.('metal'),
    // Solo — `solo` is the one-press macro (the boost stage's own toggle: lifts
    // the rig + nudges delay). The four boost pedals (mid/bloom/ep/sat) are
    // each their own on/off, independent of solo (tether rig tab).
    solo:         () => looper.toggleStripStage?.('boost'),
    // Polyphonic octave pedal on/off (front of the chain, ahead of the drives).
    octave:       () => looper.toggleStripStage?.('octave'),
    boostMid:     () => looper.toggleStripStage?.('boostMid'),
    boostBloom:   () => looper.toggleStripStage?.('boostBloom'),
    boostEp:      () => looper.toggleStripStage?.('boostEp'),
    boostSat:     () => looper.toggleStripStage?.('boostSat'),
    rigPanel:     () => document.getElementById('btn-looper')?.click(),
    loopPlayStop: () => document.getElementById(looper.isPlaying?.() ? 'btn-looper-stop' : 'btn-looper-play')?.click(),
    // recStart / recStop are idempotent on purpose — the DOIO pad and MIDI map
    // them to two fixed keys. recToggle is the one-button form the tether uses
    // (arm → cancel a running count-in → stop), so the pad shows one state.
    recStart:     () => { if (!looper.isRecording?.() && !looper.isArming?.()) document.getElementById('btn-looper-record')?.click(); },
    recStop:      () => { if (looper.isRecording?.() || looper.isArming?.())  document.getElementById('btn-looper-record')?.click(); },
    recToggle:    () => document.getElementById('btn-looper-record')?.click(),
    recDelayCycle: () => looper.cycleRecordDelay?.(),
    recTransient: () => looper.toggleRecordTransient?.(),
    grab:         () => document.getElementById('btn-looper-retro')?.click(),
    // Lick practice: pull the last few seconds of captured app audio into the deck.
    deckGrab:     () => { void grabIntoDeck(); },
    camSize:      () => { if (btnCamera.style.display !== 'none') btnCamera.click(); },
    camNext:      () => {
      if (camSelect && !camSelect.disabled && camSelect.options.length > 1) {
        camSelect.selectedIndex = (camSelect.selectedIndex + 1) % camSelect.options.length;
        camSelect.dispatchEvent(new Event('change'));
      }
    },
    camMirror:    () => { if (btnCamMirror.style.display !== 'none') btnCamMirror.click(); },
    camRotate:    () => { if (btnCamRotate.style.display !== 'none') btnCamRotate.click(); },
    qualePrev:    () => qualeStep(-1),
    qualeNext:    () => qualeStep(+1),
    phasePrev:    () => phaseShift(-1),
    phaseNext:    () => phaseShift(+1),
    springToggle: () => looper.toggleStripStage?.('spring'),
    delayToggle:  () => looper.toggleStripStage?.('delay'),
    reverbToggle: () => looper.toggleStripStage?.('reverb'),
    compToggle:   () => looper.toggleStripStage?.('comp'),
    freeze:       () => document.getElementById('btn-rig-freeze')?.click(),   // grab / layer
    freezePop:    () => looper.freezePop?.(),
    freezeRegrab: () => looper.freezeRegrab?.(),
    freezeClear:  () => looper.freezeClear?.(),
    strudelPlayStop: () => document.getElementById(strudel.isPlaying?.() ? 'btn-strudel-stop' : 'btn-strudel-play')?.click(),
    voxMute:      () => document.getElementById('btn-vocoder-mute')?.click(),
    pause:        () => btnPause.click(),
    blackout:     () => setBlackout(!core.isRenderSuspended()),
  };

  // ── Global code API (globalThis.qualia + Strudel pattern functions) ───────
  // The full live-coding control surface — quales, params, top-level fx,
  // camera/pose, entanglement, audio engines. code-api.js merges onto the
  // object strudel-hydra created and registers quale()/qset()/… into Strudel
  // once its globals appear. The `page` helpers below reuse the SAME code
  // paths as the UI controls (select handlers, preset buttons, sliders) so
  // code-driven changes keep the chrome in sync and persist identically.
  installCodeApi({
    core, mesh, strudel, audio, sequencer, looper, vocoder, harmonizer, modem, filePlayer,
    pose, overlay, camWalk, logoMark, fader,
    echoCtl: {
      isEnabled: () => echo.isEnabled(), setEnabled: setEchoEnabled, burst: (lines) => echo.burst(lines),
      isTetherEnabled: () => echo.isTetherEnabled(), setTetherEnabled: setTetherEchoEnabled,
      isTetherZen: () => echo.isTetherZen(), setTetherZen: setTetherEchoZen,
      getTetherFade: () => echo.getTetherFade(), setTetherFade,
    },
    page: {
      applySceneChange: (fn) => quantizedSceneChange(() => { runSceneTransition(); fn(); }),
      qualeStep,
      phaseShift,
      setPhasePeriod,
      getPhasePeriod: () => autoPhaseSeconds,
      // Remembered dwell (never 0) — what `autoPhase(true)` / the toggle
      // resumes to after a lane's auto-yield switched the timer off.
      getPhaseDwell: () => autoPhasePeriodSec,
      setPhaseStyle: (s) => {
        if (!AUTO_PHASE_STYLES.includes(s)) return;
        autoPhaseStyle = s;
        autoPhaseStepCount = 0;   // style change starts fresh, same as the select
        if (phaseStyleSelect) phaseStyleSelect.value = s;
        settings.save();
      },
      getPhaseStyle: () => autoPhaseStyle,
      setCyclePeriod,
      getCyclePeriod: () => autoCycleSeconds,
      getCycleDwell: () => autoCyclePeriodSec,
      /** Arm counter for 'cycle' | 'phase' — see autoArmEpoch* above. */
      autoArmEpoch: (kind) => (kind === 'cycle' ? autoArmEpochCycle : autoArmEpochPhase),
      // One-shot pulse on the auto toggle a pattern lane just stood down. The
      // button losing its .active tint is the state, but a quiet change in a
      // corner of the topbar is easy to miss at playing distance — this makes
      // the hand-off legible without a modal or a toast getting in the way.
      flashAuto: (kind) => {
        const btn = kind === 'cycle' ? btnCycle : btnPhase;
        if (!btn) return;
        btn.classList.remove('yielded');
        void btn.offsetWidth;   // reflow so a second yield restarts the animation
        btn.classList.add('yielded');
        setTimeout(() => btn.classList.remove('yielded'), 1300);
      },
      setCycleStyle: (s) => {
        if (!AUTO_CYCLE_STYLES.includes(s)) return;
        autoCycleStyle = s;
        if (cycleStyleSelect) cycleStyleSelect.value = s;
        refreshCycleBtn();
        settings.save();
      },
      getCycleStyle: () => autoCycleStyle,
      setTransition: (style, ms) => {
        if (style !== undefined && TRANSITION_STYLES.includes(style)) {
          transitionStyle = style;
          if (transStyleSelect) transStyleSelect.value = style;
        }
        if (ms !== undefined && Number.isFinite(+ms) && +ms > 0) {
          transitionMs = Math.round(+ms);
          // The select only lists the stock durations; a custom ms still works,
          // the dropdown face just won't show it.
          if (transMsSelect && TRANSITION_MS_OPTS.includes(transitionMs)) {
            transMsSelect.value = String(transitionMs);
          }
        }
        if (style !== undefined || ms !== undefined) settings.save();
        return { style: transitionStyle, ms: transitionMs };
      },
      setQuantize: (mode) => {
        if (mode !== undefined) {
          quantizeScene = mode === 'cycle' ? 'cycle' : 'off';
          const sel = document.getElementById('transition-quant');
          if (sel) sel.value = quantizeScene;
          settings.save();
        }
        return quantizeScene;
      },
      setGlitchMode,
      getGlitchModes: () => ({ ...glitchModes }),
      setBlackout,
      setZen,
      setPaused,
      setFullscreen,
      setCamWalkOn,
      setLogoOn,
      setOverlay,
      // The user's layer state — nightcall reads through a horns flash.
      getOverlay: (key) => (key === 'nightcall' ? nightcallUserOn() : overlay.getOption(key)),
      onCodeMode: (on) => refreshCodeBtn(on),
      // Metal horns 🤘 — detection toggle + reaction config (see the horns
      // block above; same paths as the pose-menu button).
      setHornsOn,
      getHornsOn: () => hornsOn,
      getHornsConfig: () => ({ ...hornsConfig }),
      getHardKickConfig: () => ({ ...hardKickConfig }),
      patchHardKickConfig: (c) => {
        if (c === 'default') Object.assign(hardKickConfig, HARD_KICK_DEFAULTS);
        else patchHardKickConfig(c);
        settings.save();
      },
      getHardKicks: () => ({
        count: hardKickCount,
        agoMs: lastHardKickAt ? Math.round(performance.now() - lastHardKickAt) : null,
      }),
      // ASCII tunables via the page so the card repaints and settings persist.
      patchAsciiConfig: (c) => { overlay.setAsciiConfig(c); syncAsciiCard(); settings.save(); },
      patchHornsConfig: (c) => {
        if (!c || typeof c !== 'object') return;
        patchHornsConfig(c);
        syncHornsCard();
        settings.save();
      },
      getHatConfig: () => hatRt?.getConfig() ?? null,
      patchHatConfig: (c) => { if (!hatRt) return null; hatRt.configure(c); if (c && 'glow' in c) overlay.setOption('hatGlow', hatRt.getConfig().glow); refreshHandsEnabled(); settings.save(); return hatRt.getConfig(); },
      pickHat: (x, y) => { const ok = hatRt?.pick(+x, +y); refreshHandsEnabled(); return !!ok; },
      getHatState: () => (pose.frame.hat ? { ...pose.frame.hat } : null),
      getHatTips: () => hatRt?.count() ?? 0,
      fireHatTip: () => hatRt?.fireTip(),
      getHornsCount: () => hornsDetector.count(),
      isHornsActive: () => hornsDetector.active(),
      // A manual fire still pops from the hand when one is in view throwing horns.
      fireHorns: () => hornsFire(core.field?.pose?.hands?.landmarks),
      setAudioMode: (m) => setAudioMode(m).catch(err => console.warn('[qualia] code api setAudioMode:', err)),
      getAudioMode: () => audioMode,
      setAudioTunables: (t) => {
        audio.setTunables(t);
        audioPanel.setTunables(t);
        audioPanel.setActivePreset(null);
        settings.save();
      },
      applyAudioPreset: (name) => {
        const p = AUDIO_PRESETS[name];
        if (!p) { console.warn(`[qualia] unknown audio preset "${name}"`); return false; }
        audio.setTunables(p);
        audioPanel.setTunables(p);
        audioPanel.setActivePreset(name);
        settings.save();
        return true;
      },
      setPoseSmoothing: (v) => {
        poseSmoothingValue = clampSmoothing(Number(v) || 0);
        pose.setSmoothing(poseSmoothingValue);
        if (smoothInput) smoothInput.value = String(poseSmoothingValue);
        if (smoothVal) smoothVal.textContent = `${Math.round(poseSmoothingValue * 100)}%`;
        settings.save();
      },
      setPoseScale: (v) => {
        pose.setScale(v);
        paintPoseScale();
        settings.save();
      },
      setPoseOffset: (axis, v) => {
        if (axis === 'y') pose.setOffsetY(v); else pose.setOffsetX(v);
        paintPoseOffset();
        settings.save();
      },
      setPoseModel: async (q) => {
        await pose.setModelQuality(q);
        if (poseModelSelect) poseModelSelect.value = pose.getModelQuality();
        settings.save();
        return pose.getModelQuality();
      },
      setLowLight: (cfg) => {
        pose.setLowLight(cfg);
        paintLowLight();
        settings.save();
        return pose.getLowLight();
      },
      setDetectZoom: (v) => {
        pose.setDetectZoom(v);
        paintDetectZoom();
        settings.save();
        return pose.getDetectZoom();
      },
      setDarkStage,
      getDarkStage: () => darkStageOn,
      resetPoseDefaults,
      resetCamDefaults,
      applyCamAdjust: async (patch) => {
        if (patch && typeof patch === 'object') {
          for (const [name, v] of Object.entries(patch)) await applyCamHw(name, v);
          buildCamHwRows();
        }
        return pose.getCamCaps();
      },
      setPoseSource: (v) => {
        if (!poseSelect || poseSelect.value === v) return;
        poseSelect.value = v;
        poseSelect.dispatchEvent(new Event('change'));
      },
      getPoseSource: () => poseSelect?.value ?? 'off',
      listCams,
      selectCam,
      stepCam,
      getCamDual: () => dualCam.isActive(),
      setCamDual: (on) => (on ? enableDualCam() : disableDualCam()),
      getCamDualLayout: () => dualCam.getLayout(),
      setCamDualLayout: (v) => { const l = dualCam.setLayout(String(v)); return l; },
      getCamDualState: () => dualCam.getState(),
      setCamDualPip: (c) => dualCam.setPipCorner(String(c)),
      setCamDualRotate: (cam, deg) => dualCam.setRotation((+cam === 2) ? 1 : 0, +deg),
      setCamDualSwap: (on) => dualCam.setSwap(!!on),
      setCamDualPose: (on) => dualCam.setPose2(!!on),
      setCamDualSplit: (v) => dualCam.setSplit(v),
      setCamDualPipSize: (v) => dualCam.setPipSize(v),
      setCamDualBlendMode: (m) => dualCam.setBlendMode(String(m)),
      setCamDualBlendMix: (v) => dualCam.setBlendMix(v),
      getCamDualFrame: (cam) => dualCam.getFrame((+cam === 2) ? 1 : 0),
      setCamDualFrame: (cam, patch) => dualCam.setFrame((+cam === 2) ? 1 : 0, patch),
      getActiveCam: () => {
        const id = pose.getActiveDeviceId?.() || null;
        return id ? { id, label: pose.getActiveLabel?.() || '' } : null;
      },
      getCamSize: getCamSizeName,
      setCamSize: setCamSizeByName,
      getCamUnderOpacity: () => camUnderOpacity,
      setCamUnderOpacity: (v) => setCamUnderOpacity(v),
      setCamShown,
      getCamSplit: () => SPLIT_ALIAS_OUT[splitMode] || splitMode,
      setCamSplit: setSplitByName,
      setCamRotation: setCamRotationUI,
      setCamMirror: setCamMirrorUI,
      setPoseThresholds: async (t) => {
        await pose.setThresholds(t);
        syncPoseTuningUI();
        settings.save();
      },
      setPoseLinger: (ms) => { pose.setLingerMs(ms); syncPoseTuningUI(); settings.save(); },
      setPoseFps: (f) => { pose.setDetectFps(f); syncPoseTuningUI(); settings.save(); },
      setNumPoses: async (n) => {
        await pose.setNumPoses(n);
        if (posesSelect) posesSelect.value = String(pose.getNumPoses());
        settings.save();
      },
      captureQualem,
      applyQualem,
      refreshQualemList: () => renderQualemList(),
      getEntangle: () => entangleEngine,
    },
  });

  // Live-coding mode (code-mode.js via qualia.code): the topbar "code" button
  // and ⇧L both go through the api, so the echo strip shows the calls.
  const btnCode = document.getElementById('btn-code');
  function refreshCodeBtn(on = !!globalThis.qualia?.code?.()) {
    if (!btnCode) return;
    btnCode.classList.toggle('active', on);
    btnCode.setAttribute('aria-pressed', String(on));
  }
  const toggleCodeMode = () => globalThis.qualia?.code?.(!globalThis.qualia.code());
  btnCode?.addEventListener('click', toggleCodeMode);
  refreshCodeBtn();
  // DOIO 16-key grid (row-major) + the 3 knob-pushes + blackout, as MIDI note
  // numbers. Reflash the pad to send these Note-On numbers (see the keymap
  // doc). Knob *turns* stay on CC1/CC2/CC7 (absolute 0–1) in the CC handler.
  const MIDI_NOTE_ACTIONS = {
    60: 'tuner',     61: 'earth',       62: 'metal',        63: 'rigPanel',
    64: 'loopPlayStop', 65: 'recStart',  66: 'recStop',     67: 'grab',
    68: 'camSize',   69: 'camNext',     70: 'camMirror',    71: 'camRotate',
    72: 'qualePrev', 73: 'qualeNext',   74: 'phasePrev',    75: 'phaseNext',
    76: 'pause',     77: 'delayToggle', 78: 'reverbToggle', 79: 'blackout',
    80: 'solo',      // past the 16-key grid — map a spare key/knob-push to it
    81: 'octave',
  };

  // A focused <select> swallows every hotkey (it has to: letters are its
  // type-ahead), and a select keeps focus after a pick — so choosing a camera,
  // a device or a preset with the mouse left the pad dead until something else
  // was clicked. Release focus once a pointer pick lands. A pick made with the
  // keyboard keeps focus, so arrowing through a closed select still works.
  let selectKeyAt = 0;
  document.addEventListener('keydown', (e) => {
    if (/** @type {Element} */ (e.target)?.tagName === 'SELECT') selectKeyAt = performance.now();
  }, true);
  document.addEventListener('change', (e) => {
    const el = /** @type {HTMLElement} */ (e.target);
    if (el?.tagName === 'SELECT' && performance.now() - selectKeyAt > 500) el.blur();
  }, true);

  window.addEventListener('keydown', (e) => {
    // Ctrl/Cmd/Alt combos belong to the browser/OS — never let a bare-key hotkey
    // fire on paste, zoom, reload, etc. (Shift IS a hotkey modifier: ⇧V prev fx,
    // ⇧I prev phase, ⇧R record — so it must pass through.)
    if (e.ctrlKey || e.metaKey || e.altKey) return;

    // Code-editor panels own every keystroke while focused — they're text editors,
    // so a hotkey must never steal a character mid-livecode.
    if (strudel.isOpen()   && document.activeElement?.closest('#strudel-panel'))   return;
    if (sequencer.isOpen() && document.activeElement?.closest('#sequencer-panel')) return;
    if (vocoder.isOpen()   && document.activeElement?.closest('#vocoder-panel'))   return;

    // A focused TEXT-ENTRY field (typing) swallows hotkeys so we don't hijack it.
    // Crucially this is NOT a blanket "any control in the rig panel" guard like it
    // used to be: the rig panel (#looper-panel) is all sliders/buttons, and the
    // knob keys ([ ] - = , .) are meant to nudge them — so clicking a rig slider
    // no longer kills the pad. Only real typing surfaces bail.
    const ae = e.target;
    if (ae && (
      ae.isContentEditable ||
      ae.tagName === 'TEXTAREA' ||
      ae.tagName === 'SELECT' ||
      (ae.tagName === 'INPUT' && !NON_TEXT_INPUT_TYPES.has(ae.type))
    )) return;

    // Knob nudges first, by physical key — robust to layout/NumLock/IME. The
    // e.key cases below stay as a fallback for pads that send only a character
    // (e.code empty/unknown); a key that matches here returns before the switch
    // so it can't double-fire.
    const knob = KNOB_BY_CODE[e.code];
    if (knob) { knob(); e.preventDefault(); return; }

    // A held key auto-repeats ~30×/s. Every action below is a toggle or a
    // step, so a pad held a moment too long (or a foot resting on a switch)
    // flapped a pedal on/off, stepped through a dozen quales, or started and
    // stopped a recording. Only the knob keys are meant to repeat.
    if (e.repeat && !KNOB_KEYS.has(e.key)) {
      // Still ours to swallow: don't let a held Space scroll or Backspace navigate.
      if (e.key === ' ' || e.key === 'Backspace') e.preventDefault();
      return;
    }

    switch (e.key.toLowerCase()) {
      case 'v': if (e.shiftKey) padActions.qualePrev(); else padActions.qualeNext(); break;   // quale prev / next
      case 'a': btnAudio.click(); break;
      case 's':
        // ⇧S = play / pause the pattern (transport); S alone = show/hide panel.
        if (e.shiftKey) padActions.strudelPlayStop();
        else document.getElementById('btn-strudel').click();
        break;
      case 'q': document.getElementById('btn-sequencer').click(); break;
      case 'w':
        // ⇧W = mute / unmute the vox output; W alone = show/hide panel.
        if (e.shiftKey) padActions.voxMute();
        else document.getElementById('btn-vocoder').click();
        break;
      case 'p': {
        const opts = ['off','camera'];
        const i = opts.indexOf(poseSelect.value);
        poseSelect.value = opts[(i + 1) % opts.length];
        poseSelect.dispatchEvent(new Event('change'));
        break;
      }
      case 'c': padActions.camSize(); break;
      case 'r':
        // Shift+R toggles screen recording (R alone is camera-rotate).
        if (e.shiftKey) btnRecord?.click();
        else padActions.camRotate();
        break;
      case 'm': padActions.camMirror(); break;
      case 'j': btnSkel.click(); break;
      case 'f': btnSparks.click(); break;
      // G = show/hide the rig panel (aura has no hotkey — its overlay button
      // stays in the layers menu). ⇧G = switch the rig between mini
      // (pedalboard) and full, opening it first if it's closed.
      case 'g':
        if (e.shiftKey) {
          if (!looper.isOpen()) padActions.rigPanel();
          document.getElementById('btn-rig-mini')?.click();
        } else padActions.rigPanel();
        break;
      case 'o': if (e.shiftKey) padActions.deckGrab(); break;   // ⇧O = grab app audio into the deck
      case 'b': if (e.shiftKey) btnCrawler?.click(); else btnRipples.click(); break;   // ripples / ⇧ crawler
      case 't': if (e.shiftKey) cycleTheme(1); else btnAscii.click(); break;   // ascii / ⇧ next theme
      case 'k': btnMosh.click(); break;
      case 'e': if (e.shiftKey) btnVoxel?.click(); else btnEdge.click(); break;   // edge / ⇧ voxel
      case 'y': btnStitch?.click(); break;
      case 'u': btnWalk?.click(); break;   // cam walk on/off
      // Phase/cycle are on/off toggles (the dwell keeps its own picker), so
      // L/N flip the auto mode without touching the remembered period.
      case 'l': if (e.shiftKey) toggleCodeMode(); else togglePhaseAuto(); break;   // phase auto / ⇧ live coding mode
      case 'n': {
        // Shift+N cycles the negative post (N alone toggles the auto-cycle —
        // every single letter is already a pad key, so the post rides the
        // shift modifier).
        if (e.shiftKey) { btnNegative?.click(); break; }
        toggleCycleAuto();
        break;
      }
      case 'z': setZen(!core.isZen()); break;
      case 'x':
        // ⇧X = fullscreen editor (opens the panel if hidden; Esc or ⇧X
        // exits — with the caret in the editor the panel's own Esc handler
        // covers it, since this handler never sees focused-editor keys).
        // X alone = browser fullscreen.
        if (e.shiftKey) {
          if (!strudel.isOpen()) document.getElementById('btn-strudel').click();
          strudel.setFullscreenEditor?.(!strudel.getFullscreenEditor?.());
        } else btnFullscreen.click();
        break;
      case 'h': padActions.blackout(); break;   // blackout — screen off, audio keeps playing
      case ' ': padActions.pause(); e.preventDefault(); break;

      // ── Rig / looper performance hotkeys (Megalodon macro-pad friendly) ──
      case '1': padActions.earth(); break;                       // Earth drive on/off
      case '2': padActions.metal(); break;                       // Metal zone on/off
      case '`': padActions.solo(); break;                        // Solo boost on/off
      case '~': padActions.octave(); break;                      // ⇧` — octave pedal on/off
      case '3': {                                                 // Start/stop looper recording
        const recBtn = document.getElementById('btn-looper-record');
        if (recBtn) recBtn.click();
        break;
      }
      case '0': padActions.tuner(); break;                        // Tuner (opens the rig if hidden)
      // ── DOIO macro-pad: looper transport, knob-push toggles, cam, phase ───
      case '4': padActions.loopPlayStop(); break;                // Loop play / stop
      case '5': padActions.recStart(); break;                    // Start recording (idempotent)
      case '6': padActions.recStop(); break;                     // Stop recording (idempotent)
      case '7': padActions.grab(); break;                        // Grab (retro-loop)
      case 'd': padActions.delayToggle();  break;                // Delay on/off (left knob push)
      case '9': padActions.reverbToggle(); break;                // Reverb on/off (right knob push)
      case '8': padActions.camNext(); break;                     // Next camera device
      case 'i': if (e.shiftKey) padActions.phasePrev(); else padActions.phaseNext(); break;   // Phase step prev / next
      // Delay mix: [ / ]    Reverb mix: - / =    Rig master vol: , / .
      case ';': padActions.freeze(); break;                      // Freeze — grab / layer a pad
      case "'": padActions.freezePop(); break;                   // Freeze — pop the top layer
      case '\\': padActions.freezeRegrab(); break;               // Freeze — re-freeze the top layer
      case 'backspace': padActions.freezeClear(); e.preventDefault(); break;   // Freeze — clear the whole stack
      case '[': looper.nudgeStripParam?.('delay', 'mix', -0.05); break;
      case ']': looper.nudgeStripParam?.('delay', 'mix', +0.05); break;
      case '-': looper.nudgeStripParam?.('reverb', 'mix', -0.05); break;
      case '=': looper.nudgeStripParam?.('reverb', 'mix', +0.05); break;
      case ',': looper.nudgeRigLevel?.(-0.05); break;   // big knob — rig master volume
      case '.': looper.nudgeRigLevel?.(+0.05); break;

      // Controls / knob-map cheat sheet (macro-pad reference). ? is shift+/,
      // so accept bare / too for macro-pads that send the unshifted key.
      case '?':
      case '/':
        toggleControls();
        e.preventDefault();
        break;
    }
  });

  // ── MIDI controller support (DOIO reflashed to MIDI / Megalodon / generic) ─
  // Buttons → Note-On (mapped via MIDI_NOTE_ACTIONS → padActions); knob turns →
  // CC1/CC2/CC7 (absolute 0–1). Unlike the keystroke path, MIDI reaches a
  // backgrounded/occluded window and doesn't wake a sleeping display — so a
  // MIDI-flashed pad drives the full rig with the screen off. Chromium only.
  //
  // Lazy: requestMIDIAccess() pops a permission prompt, so it only runs once
  // MIDI is switched on (controls panel → "midi" toggle, persisted). If the
  // browser already granted MIDI to this origin, we connect silently on load
  // since that path can't prompt.
  const MIDI_KEY = 'voidstar.qualia.midi';
  const btnMidi = document.getElementById('btn-midi');
  let midiAccess = null;
  let midiRequest = null;
  let midiOn = false;
  function setMidiButton(on, note) {
    midiOn = on;
    if (!btnMidi) return;
    btnMidi.classList.toggle('active', on);
    btnMidi.setAttribute('aria-pressed', String(on));
    btnMidi.textContent = note || (on ? 'midi on' : 'midi off');
    if (midiMon) midiMon.hidden = !on;
    if (on) { midiMonDevices(); midiMonDraw(); }
  }

  // MIDI monitor (controls panel): connected inputs + the last few messages and
  // what each one maps to — enough to debug a controller without a DAW. A CC
  // sweep is hundreds of messages, so a repeat of the newest line's control
  // overwrites it instead of scrolling the rest away, and the DOM is only
  // touched once per frame while the panel is actually open.
  const MIDI_CC_LABELS = { 1: 'delay mix', 2: 'reverb mix', 7: 'rig master', 11: 'volume pedal', 21: 'volume pedal' };
  const MIDI_MON_LINES = 6;
  const midiMon     = document.getElementById('midi-mon');
  const midiMonDevs = document.getElementById('midi-mon-devs');
  const midiMonLog  = document.getElementById('midi-mon-log');
  const midiMonBuf = [];          // newest first: { key, text }
  let midiMonRaf = 0;
  // ── Input filter ──
  // By default every connected input on every channel drives the pad map, so a
  // second device on the machine (a synth sending notes, a sequencer's clock
  // port, an audio interface's own MIDI) could stomp pedals or switch quales.
  // Two switches, both in the monitor header and both remembered: each input
  // can be turned off by name, and the pad map can be pinned to one channel.
  // Ignored messages still show in the monitor, marked as ignored.
  const MIDI_OFF_KEY = 'voidstar.qualia.midi.off';       // JSON array of input names
  const MIDI_CH_KEY  = 'voidstar.qualia.midi.channel';   // 0 = any, 1–16
  const midiOffNames = new Set((() => {
    try { const v = JSON.parse(localStorage.getItem(MIDI_OFF_KEY) || '[]'); return Array.isArray(v) ? v.filter((n) => typeof n === 'string') : []; }
    catch { return []; }
  })());
  let midiChannel = (() => {
    try { const n = Number(localStorage.getItem(MIDI_CH_KEY)); return Number.isInteger(n) && n >= 1 && n <= 16 ? n : 0; }
    catch { return 0; }
  })();
  const midiInputName = (input) => input?.name || 'unnamed';
  /** Why a channel message from this input is ignored, or '' if it is live. */
  function midiIgnoreReason(input, status) {
    if (midiOffNames.has(midiInputName(input))) return 'input off';
    if (midiChannel && ((status & 0x0f) + 1) !== midiChannel) return `not ch${midiChannel}`;
    return '';
  }
  function midiMonDevices() {
    if (!midiMonDevs) return;
    const inputs = midiAccess ? [...midiAccess.inputs.values()] : [];
    midiMonDevs.replaceChildren();
    if (!inputs.length) { midiMonDevs.textContent = '// no inputs connected'; return; }
    const names = [...new Set(inputs.map(midiInputName))];
    for (const name of names) {
      const on = !midiOffNames.has(name);
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'midi-dev' + (on ? ' on' : '');
      b.textContent = name;
      b.setAttribute('aria-pressed', String(on));
      b.title = on ? 'Listening to this input — click to ignore it' : 'Ignored — click to listen to this input';
      b.addEventListener('click', () => {
        if (midiOffNames.has(name)) midiOffNames.delete(name); else midiOffNames.add(name);
        try { localStorage.setItem(MIDI_OFF_KEY, JSON.stringify([...midiOffNames])); } catch {}
        midiMonDevices();
      });
      midiMonDevs.append(b);
    }
    const sel = document.createElement('select');
    sel.className = 'midi-ch';
    sel.title = 'Channel the pad map listens on';
    for (let c = 0; c <= 16; c++) {
      const o = document.createElement('option');
      o.value = String(c); o.textContent = c ? `ch ${c}` : 'any ch';
      sel.append(o);
    }
    sel.value = String(midiChannel);
    sel.addEventListener('change', () => {
      midiChannel = Number(sel.value) || 0;
      try { localStorage.setItem(MIDI_CH_KEY, String(midiChannel)); } catch {}
    });
    midiMonDevs.append(sel);
  }
  function midiMonDraw() {
    midiMonRaf = 0;
    if (!midiMonLog || !midiOn || !controlsPanel?.classList.contains('visible')) return;
    midiMonLog.textContent = midiMonBuf.length
      ? midiMonBuf.map((l) => l.text).join('\n')
      : 'waiting — move a pedal / knob or press a pad…';
  }
  function midiMonPush(e) {
    const [status, d1 = 0, d2 = 0] = e.data;
    if (status >= 0xf0) return;                    // clock / active sensing / sysex — would flood
    const type = status & 0xf0, ch = (status & 0x0f) + 1;
    let what, val, maps = '';
    switch (type) {
      case 0xb0: what = `CC${d1}`;   val = d2; maps = MIDI_CC_LABELS[d1] || ''; break;
      case 0x90: what = `note ${d1}${d2 ? '' : ' off'}`; val = d2; maps = d2 ? (MIDI_NOTE_ACTIONS[d1] || '') : 'ignored'; break;
      case 0x80: what = `note ${d1} off`; val = d2; maps = 'ignored'; break;
      case 0xe0: what = 'pitch bend'; val = (d2 << 7) | d1; break;
      case 0xc0: what = 'program';    val = d1; break;
      case 0xd0: what = 'pressure';   val = d1; break;
      default:   what = 'aftertouch'; val = d2; break;
    }
    const dev = (e.target?.name || 'midi').slice(0, 14);
    const key = `${dev}|${ch}|${what}`;
    const ignored = midiIgnoreReason(e.target, status);
    if (ignored) maps = `ignored (${ignored})`;
    const text = `${dev.padEnd(14)} ${what.padEnd(12)} ${String(val).padStart(5)}  ch${String(ch).padEnd(2)} → ${maps || 'unmapped'}`;
    if (midiMonBuf[0]?.key === key) midiMonBuf[0].text = text;
    else { midiMonBuf.unshift({ key, text }); midiMonBuf.length = Math.min(midiMonBuf.length, MIDI_MON_LINES); }
    if (!midiMonRaf && controlsPanel?.classList.contains('visible')) midiMonRaf = requestAnimationFrame(midiMonDraw);
  }

  // Messages that arrived while the panel was shut show up when it opens.
  if (controlsPanel && midiMonLog) {
    new MutationObserver(midiMonDraw).observe(controlsPanel, { attributes: true, attributeFilter: ['class'] });
  }

  function onMIDIMessage(e) {
    midiMonPush(e);
    const [status, d1, d2] = e.data;
    if (status >= 0xf0) return;                    // clock / sysex / active sensing: never mapped
    if (midiIgnoreReason(e.target, status)) return;
    const type = status & 0xf0;
    // Note-On (buttons) — fire the mapped pad action on press. A Note-On
    // with velocity 0 is the conventional Note-Off, so ignore it; Note-Off
    // (0x80) is ignored too (buttons act on press, like the keystrokes).
    if (type === 0x90 && d2 > 0) {
      padActions[MIDI_NOTE_ACTIONS[d1]]?.();
      return;
    }
    if (type !== 0xb0) return;                     // otherwise, CC only
    const cc = d1, norm = d2 / 127;
    switch (cc) {
      case 1:  looper.setStripParam?.('delay', 'mix', norm);  break;  // CC1 — delay mix
      case 2:  looper.setStripParam?.('reverb', 'mix', norm); break;  // CC2 — reverb mix
      case 7:  looper.setRigLevel?.(norm);                    break;  // CC7 (volume) — rig master
      case 11:                                                        // CC11 (expression) — post-drive volume pedal
      case 21: looper.setStripParam?.('vol', 'level', norm);  break;  // CC21 — same; what a DOREMIDI MPC-10 sends out of the box
    }
  }
  function bindMidiInputs(handler) {
    if (!midiAccess) return;
    for (const input of midiAccess.inputs.values()) input.onmidimessage = handler;
  }
  function enableMidi() {
    if (!navigator.requestMIDIAccess) { setMidiButton(false, 'midi n/a'); return; }
    if (midiAccess) { bindMidiInputs(onMIDIMessage); setMidiButton(true); return; }
    if (midiRequest) return;
    midiRequest = navigator.requestMIDIAccess().then((midi) => {
      midiAccess = midi;
      bindMidiInputs(onMIDIMessage);
      midi.onstatechange = () => {
        if (midiOn) bindMidiInputs(onMIDIMessage);
        midiMonDevices();
      };
      setMidiButton(true);
    }).catch(() => {
      try { localStorage.removeItem(MIDI_KEY); } catch {}
      setMidiButton(false, 'midi blocked');
    }).finally(() => { midiRequest = null; });
  }
  function disableMidi() {
    bindMidiInputs(null);
    setMidiButton(false);
  }
  btnMidi?.addEventListener('click', () => {
    const on = btnMidi.getAttribute('aria-pressed') !== 'true';
    try { localStorage.setItem(MIDI_KEY, on ? '1' : '0'); } catch {}
    if (on) enableMidi(); else disableMidi();
  });
  if (!navigator.requestMIDIAccess) setMidiButton(false, 'midi n/a');
  else {
    let pref = null;
    try { pref = localStorage.getItem(MIDI_KEY); } catch {}
    if (pref === '1') enableMidi();
    else if (pref === null) {
      // Never toggled: auto-connect only when the grant already exists (no prompt).
      navigator.permissions?.query({ name: 'midi' })
        .then((st) => { if (st.state === 'granted') enableMidi(); })
        .catch(() => {});
    }
  }

  // ── FPS / level HUD + diagnostics panel ───────────────────────────────────
  // Per-frame rising-edge detection on transient pulses powers the rolling
  // 5-second counters in the diagnostics panel. The DOM updates are
  // throttled to the fps callback (~5×/sec) and skipped entirely when the
  // diagnostics card is collapsed.
  const diagFpsEl    = document.getElementById('diag-fps');
  const diagMsEl     = document.getElementById('diag-ms');
  const diagBassEl   = document.getElementById('diag-bass');
  const diagMidsEl   = document.getElementById('diag-mids');
  const diagHighsEl  = document.getElementById('diag-highs');
  const diagRmsEl    = document.getElementById('diag-rms');
  const diagBeatEl   = document.getElementById('diag-beat');
  const diagSnareEl  = document.getElementById('diag-snare');
  const diagHatEl    = document.getElementById('diag-hat');
  const diagPosesEl  = document.getElementById('diag-poses');
  const diagCard     = document.getElementById('diag-card');
  // Session health rows (heap / dom / jank / audio contexts / glitches) —
  // sampled 1×/s only while the card is open. Strudel's context isn't under
  // the unlock watch, so hand it in.
  createPerfHealth({
    isOpen: () => !!diagCard && !diagCard.classList.contains('collapsed'),
    els: {
      heap:   document.getElementById('diag-heap'),
      dom:    document.getElementById('diag-dom'),
      jank:   document.getElementById('diag-jank'),
      audio:  document.getElementById('diag-audio'),
      glitch: document.getElementById('diag-glitch'),
    },
    // Only once Strudel is tapped — getAudioContext() lazily CREATES its context.
    extraContexts: () => { try { return audio.hasSource('strudel') ? [globalThis.getAudioContext?.()] : []; } catch { return []; } },
  });
  const beatTimes = [], snareTimes = [], hatTimes = [];
  function pruneOlderThan(arr, cutoff) {
    while (arr.length && arr[0] < cutoff) arr.shift();
  }
  let prevBeat = 0, prevSnare = 0, prevHat = 0;
  // onTick (full rAF rate, not the viz frame cap) so beat counts stay accurate
  // even when the visual render is throttled to a low fps.
  core.onTick((field) => {
    const a = field.audio;
    const now = performance.now();
    // Prune here, not only when the diag card is open: collapsed (the default)
    // these three arrays used to grow by every kick/snare/hat for the whole set.
    if (beatTimes.length + snareTimes.length + hatTimes.length > 96) {
      const cutoff = now - 5000;
      pruneOlderThan(beatTimes, cutoff); pruneOlderThan(snareTimes, cutoff); pruneOlderThan(hatTimes, cutoff);
    }
    if (a.beat.pulse  > 0.95 && prevBeat  < 0.95) beatTimes.push(now);
    if (a.mids.pulse  > 0.95 && prevSnare < 0.95) snareTimes.push(now);
    if (a.highs.pulse > 0.95 && prevHat   < 0.95) hatTimes.push(now);
    prevBeat = a.beat.pulse; prevSnare = a.mids.pulse; prevHat = a.highs.pulse;
  });

  // ── Hard-kick detector (shared) ──────────────────────────────────────────
  // Detects rising-edge sub-bass kicks: bass pulse above a strict threshold,
  // the kick's peak bass ≥ `ratio` of a slowly-decaying recent-rolling peak
  // (~6s half-life so quiet stretches re-calibrate) and over a small silence
  // floor, and bass dominates mids/highs (rejects snares + full-spectrum
  // metal hits). A cooldown (10s default) keeps it "occasional" rather than
  // every kick. Gates are tunable: qualia.audio.kick({...}).
  //
  // Two consumers downstream:
  //   - the glitch blip/flip handler (ASCII / mosh / edge flares)
  //   - the beat-sync auto-cycle (when enabled — gated by the dwell time)
  // Both read `lastHardKickAt`; their per-event consume tracking (compare
  // against a previously-seen timestamp) prevents double-fires.
  //
  // Also tracks `lastBeatAt` (any rising-edge beat regardless of strength),
  // which the beat-sync auto-phase consumer reads.
  let bassPeakEma     = 0;
  let prevReactiveBeat = 0;
  let prevAnyBeat      = 0;
  let lastHardKickAt   = 0;
  let lastBeatAt       = 0;
  let kickPendingUntil = 0;   // onset window open (see HARD_KICK_WINDOW_MS)
  let kickBass = 0, kickOther = 0;
  let hardKickCount = 0;
  // onTick (full rAF rate): the hard-kick detector's per-frame EMA decay and
  // rising-edge detection are tuned to display cadence — gating them behind a
  // low viz fps cap would miss kicks and mis-calibrate the rolling peak.
  core.onTick((field) => {
    const a = field.audio;
    const now = performance.now();
    const beat = a.beat.pulse;
    const bass = a.bands.bass;
    const mids = a.bands.mids;
    const highs = a.bands.highs;
    // Generic beat tracker — rising edge of beat.active (a softer threshold
    // than hard-kick). Used by phase beat-sync.
    if (a.beat.active && prevAnyBeat < 0.5) lastBeatAt = now;
    prevAnyBeat = a.beat.active ? 1 : 0;
    // Hard-kick — rising edge above the strict pulse threshold, with all
    // the gating gates passing. Decays the rolling peak on a real-time half-
    // life (not per-frame) so silence re-calibrates the "powerful" baseline at
    // the same rate regardless of the reactivity cadence / display refresh.
    bassPeakEma = decay(bassPeakEma, field.reactDt, HARD_KICK_PEAK_HALF_S);
    const rising = beat > HARD_KICK_PULSE_THRESH && prevReactiveBeat <= HARD_KICK_PULSE_THRESH;
    prevReactiveBeat = beat;
    // The beat fires on the onset frame, but the bass band is smoothed (band
    // EMA), so on that frame it's still climbing — a loud kick read there sat
    // well under its real level and the floor almost never passed. So an onset
    // opens a short window and the gates judge the kick by its PEAK bass
    // (with mids/highs taken on that same frame).
    if (rising && !kickPendingUntil) {
      kickPendingUntil = now + HARD_KICK_WINDOW_MS;
      kickBass = bass; kickOther = Math.max(mids, highs);
    } else if (kickPendingUntil && bass > kickBass) {
      kickBass = bass; kickOther = Math.max(mids, highs);
    }
    if (kickPendingUntil && now >= kickPendingUntil) {
      kickPendingUntil = 0;
      const k = hardKickConfig;
      const cooledDown  = (now - lastHardKickAt) >= k.cooldown;
      const isLoud      = kickBass >= k.floor;
      const isPeakLevel = kickBass >= bassPeakEma * k.ratio;
      const isSubBass   = kickBass >= kickOther * k.dominance;
      if (kickBass > bassPeakEma) bassPeakEma = kickBass;
      if (cooledDown && isLoud && isPeakLevel && isSubBass) {
        lastHardKickAt = now;
        hardKickCount++;
      }
    }
  });

  // ── Glitch reactive trigger ──────────────────────────────────────────────
  // Subscribes to the shared hard-kick detector above. When at least one of
  // the glitches is in 'blip' / 'flip' mode, every fresh hard-kick advances a
  // round-robin over that set and triggers the next one — two blips
  // alternate, three cycle, and so on (the overlay's own post-pass mutex
  // enforces only one visible glitch at a time, so triggering one cleanly
  // avoids last-iteration-wins flicker). The cursor tracks the last WINNER's
  // name rather than an index so mode changes between kicks can't skip or
  // double-fire an entry.
  // Flip is a two-kick toggle: the kick that brings a flip glitch up is
  // followed by a kick that takes it down again and restores the DEFAULT
  // look (the glitch in 'on', else unprocessed) — that "return" kick does
  // not advance the rotation. So with flips A and B the stage goes
  // default → A → default → B → default → A …; a single flip alternates
  // on/off exactly as before. A blip flashes over the default and the
  // default comes back when its window closes.
  let glitchLastConsumedHardKickAt = 0;
  let glitchLastWinner = null;
  let flipShowing = null;   // the flip glitch the last kick brought up, if any
  function dropFlip() {
    overlay.setOption(flipShowing, false);
    flipShowing = null;
    restoreDefaultGlitch();
  }
  function raiseGlitch(winner, now) {
    flipShowing = null;
    captureDefaultGlitch();
    glitchLastWinner = winner;
    overlay.setOption(winner, true);
    if (glitchModes[winner] === 'blip') blipExpiresAt[winner] = now + BLIP_DURATION_MS;
    else flipShowing = winner;
  }
  // onTick (full rAF rate): consume hard-kicks and auto-clear blip windows
  // promptly regardless of the viz frame cap; overlay.setOption just flips a
  // flag, the visible change lands on the next rendered frame.
  core.onTick((field) => {
    const reactive = GLITCH_KEYS.filter(g =>
      glitchModes[g] === 'blip' || glitchModes[g] === 'flip');
    if (reactive.length === 0) {
      for (const g of GLITCH_KEYS) blipExpiresAt[g] = 0;
      flipShowing = null;
      return;
    }
    const now = performance.now();
    if (lastHardKickAt > glitchLastConsumedHardKickAt) {
      glitchLastConsumedHardKickAt = lastHardKickAt;
      if (flipShowing && glitchModes[flipShowing] === 'flip' && overlay.getOption(flipShowing)) {
        // Return kick — drop the flip, bring the default back.
        dropFlip();
      } else {
        // indexOf is -1 when the last winner left the set (mode changed) or
        // on the first kick — either way the rotation restarts at entry 0.
        raiseGlitch(reactive[(reactive.indexOf(glitchLastWinner) + 1) % reactive.length], now);
      }
    }
    // Auto-clear any active blips whose windows have elapsed.
    for (const g of reactive) {
      if (glitchModes[g] === 'blip' && blipExpiresAt[g] && now >= blipExpiresAt[g]) {
        overlay.setOption(g, false);
        blipExpiresAt[g] = 0;
        restoreDefaultGlitch();
      }
    }
  });

  // The engines' perFrame hooks ride the reactivity tick (~60 Hz, not gated
  // by the viz cap), NOT the ~5 Hz onFps heartbeat they used to share with
  // the HUD: strudel.perFrame refreshes globalThis.a.fft (Hydra patterns read
  // it — at 5 Hz "audio-reactive" Hydra visibly stair-stepped), and
  // sequencer.perFrame drains the playhead step from the audio thread (at
  // 5 Hz it skipped cells at faster tempos). Each is a few scalar copies /
  // an int compare per tick — no allocation, nothing when idle.
  core.onTick(() => {
    strudel.perFrame();
    sequencer.perFrame();
    looper.perFrame();
  });

  core.onFps((fps, field) => {
    if (diagCard && !diagCard.classList.contains('collapsed')) {
      const a = field.audio;
      const cutoff = performance.now() - 5000;
      pruneOlderThan(beatTimes,  cutoff);
      pruneOlderThan(snareTimes, cutoff);
      pruneOlderThan(hatTimes,   cutoff);
      diagFpsEl.textContent   = `${fps}`;
      diagMsEl.textContent    = `${(1000 / Math.max(fps, 1)).toFixed(1)}ms`;
      diagBassEl.textContent  = audio.isEnabled() ? a.bands.bass.toFixed(2)  : '—';
      diagMidsEl.textContent  = audio.isEnabled() ? a.bands.mids.toFixed(2)  : '—';
      diagHighsEl.textContent = audio.isEnabled() ? a.bands.highs.toFixed(2) : '—';
      diagRmsEl.textContent   = audio.isEnabled() ? a.rms.toFixed(2)         : '—';
      diagBeatEl.textContent  = `${beatTimes.length}`;
      diagSnareEl.textContent = `${snareTimes.length}`;
      diagHatEl.textContent   = `${hatTimes.length}`;
      diagPosesEl.textContent = `${field.pose.people.length}`;
    }
  });

  // ── Boot ──────────────────────────────────────────────────────────────────
  async function boot(opts = {}) {
    overlayUI.classList.add('hidden');
    const initialFx = mesh.get(stored.fxId)?.id || mesh.ids()[0];
    try {
      await core.setActive(initialFx);
    } catch (err) {
      console.error('[qualia] initial setActive failed:', err);
      const fallback = mesh.list().find(m => m.contextType === 'canvas2d');
      if (fallback) await core.setActive(fallback.id);
    }
    core.start();

    // The Code quale's source text is a separate ~5 MB chunk, fetched on first
    // use. Pull it once the rig has settled so the service worker holds it and
    // the quale still opens at a venue with no network. Fetch only — nothing
    // is built until the quale is activated.
    setTimeout(() => {
      if (navigator.onLine === false) return;
      const idle = window.requestIdleCallback || ((fn) => setTimeout(fn, 2000));
      idle(() => { preloadCodeSource(); }, { timeout: 10000 });
    }, 20000);

    // Entanglement — audience participation layer. Self-mounts its launcher
    // (stage card), QR/moderation modal, and crowd HUD, and registers the
    // core.onTick glue that folds the crowd snapshot into field.crowd. Runs
    // dormant (no network) until the performer opens a room.
    try { entangleEngine = initEntangleUI({ core, mesh, actions: { phaseNext } }); }
    catch (err) { console.error('[qualia] entangle init failed:', err); }

    // Playback sync + tether remote. Self-mounts its launcher (stage card) and
    // modal; dormant (no network) until the performer picks a role. The
    // remote's actions dispatch through the SAME padActions map as the
    // DOIO keystrokes and MIDI notes — three input paths, one behavior.
    try {
      // wrapTetherDeps: with tether echo on, each remote command also prints
      // a "tether transmission" + its code on the api-echo strip.
      _syncRef = initSyncUI(wrapTetherDeps({
        clock: {
          get:         () => strudel.getClockState?.(),
          setCps:      (v) => strudel.setCps?.(v),
          setCyclePos: (p) => strudel.setCyclePos?.(p),
          play:        () => strudel.play?.(),
          stop:        () => strudel.stop?.(),
        },
        // A/V feed hooks (stretch layer): follower publishes the fx canvas +
        // the recordable mix; a receiving leader adopts the remote audio as
        // source 'remote' so it drives visuals and lands in recordings.
        av: {
          getCanvas:      () => core.getCanvas?.(),
          onCanvas:       (fn) => core.onCanvas?.(fn),
          getMixStream:   () => audio.getRecordableStream?.({ pin: true }),
          resumeMix:      () => audio.resumeRecordableMix?.(),
          adoptAnalyser:  (ctx, an) => audio.adoptAnalyser?.(ctx, an, 'remote'),
          releaseAdopted: () => audio.releaseAdopted?.('remote'),
        },
        actions: {
          ...padActions,
          seqPlayStop: () => { sequencer.isPlaying?.() ? sequencer.stop() : sequencer.play(); },
          // Tap-write history — undo/redo over hits the remote recorded live.
          seqUndo: () => { try { sequencer.tapUndo?.(); } catch {} },
          seqRedo: () => { try { sequencer.tapRedo?.(); } catch {} },
          seqClear: () => { try { sequencer.clearPattern?.(); } catch {} },
          // Rig signal transport (header ▶/■) — one stateful pad on the
          // remote, so it toggles; the phone's cstate `sigOn` shows the truth.
          sigPlayStop: () => { looper.isSignalOn?.() ? looper.stopSignal?.() : looper.playSignal?.(); },
          // Deck (audio-file backing track) — the same handlers the panel uses,
          // so a tether tap behaves exactly like the panel button (play routes
          // through onFilePlayClicked so a rec-with-play take still arms first).
          deckPlayStop: () => { void onFilePlayClicked(); },
          deckStop:     () => filePlayer.stop?.(),
          deckRecArm:   () => fpRecPlay?.click(),   // arm/disarm rec-with-play (persists + paints)
          deckMute:     () => fpMute?.click(),      // toggle mute (persists + paints + syncs mixer)
          // Stage automation toggles + the set clock, for the tether remote.
          walk: () => btnWalk?.click(),
          cycleAuto: toggleCycleAuto,
          phaseAuto: togglePhaseAuto,
          chronReset: () => { chron.reset(); refreshCycleBtn(); },   // ramp reads τ live — same as the card's reset button
        },
        applySlider: (id, v) => {
          switch (id) {
            case 'rig.level':  looper.setRigLevel?.(v); break;
            case 'spring.mix': looper.setStripParam?.('spring', 'mix', v); break;
            case 'delay.mix':  looper.setStripParam?.('delay', 'mix', v); break;
            case 'reverb.mix': looper.setStripParam?.('reverb', 'mix', v); break;
            // Drive gains — wire id `.gain` matches the pedals' knob label;
            // the strip param id is `drive`.
            case 'earth.gain': looper.setStripParam?.('earth', 'drive', v); break;
            case 'metal.gain': looper.setStripParam?.('metal', 'drive', v); break;
            case 'seq.volume': sequencer.setVolume?.(v); break;
            case 'deck.level': filePlayer.setLevel?.(v); break;
            case 'cps':
              // Global tempo: Strudel first (the clock), sequencer mirrored
              // directly (fromStrudel skips its debounce-echo back).
              strudel.setCps?.(v);
              try { sequencer.setCps?.(v, { fromStrudel: true }); } catch {}
              break;
          }
        },
        seqTap: (voice, gain, write) => {
          try { sequencer.tapHit?.(voice, { gain, write }); } catch {}
        },
        // Tether quale picker: jump straight to a quale by id. The id comes
        // off the wire, so it only counts if it names a registered quale.
        setQuale: (id) => {
          const mod = mesh.get(id);
          if (!mod || mod.id === core.activeId()) return;
          echo.log(`qualia.quale('${mod.id}')`);
          quantizedSceneChange(() => {
            runSceneTransition();
            core.setActive(mod.id).catch(err => console.error('[qualia] setActive failed:', err));
          });
        },
        // The picker's list — sent once per tether hello, not every snapshot.
        getCtlQuales: () => mesh.list().map(m => ({ id: m.id, name: m.name || m.id })),
        getCtlState: () => {
          let model = null;
          try { model = sequencer.patterns?.getCurrent?.() || null; } catch {}
          const activeId = core.activeId?.() || null;
          let qualeName = activeId || '';
          try { qualeName = mesh.list().find(m => m.id === activeId)?.name || qualeName; } catch {}
          let tapHist = { undo: 0, redo: 0 };
          try { tapHist = sequencer.tapHistoryDepths?.() || tapHist; } catch {}
          return {
            cps: strudel.getStrudelCps?.() ?? null,
            strudelPlaying: !!strudel.isPlaying?.(),
            seqPlaying: !!sequencer.isPlaying?.(),
            loopPlaying: !!looper.isPlaying?.(),
            // Signal transport (session-local on the host — a rig reload
            // starts stopped, which is exactly when the phone needs to see it).
            sigOn: !!looper.isSignalOn?.(),
            recording: !!looper.isRecording?.(),
            // Free-run record arming — the tether's rec button shows three
            // states (idle / counting in / rolling) and lights its mode chips.
            recArming: !!looper.isArming?.(),
            recArm: looper.getRecordArm?.() || null,
            freezeDepth: looper.freezeDepth?.() ?? 0,
            // Rig strip + stage toggles — lights the tether's on/off pads.
            earthOn:    !!looper.isStripStageOn?.('earth'),
            metalOn:    !!looper.isStripStageOn?.('metal'),
            // Solo boost + its stackable voices (voice pads light from their
            // own toggles; the solo pad says whether any of them is sounding).
            soloOn:       !!looper.isStripStageOn?.('boost'),
            octaveOn:     !!looper.isStripStageOn?.('octave'),
            boostMidOn:   !!looper.isStripStageOn?.('boostMid'),
            boostBloomOn: !!looper.isStripStageOn?.('boostBloom'),
            boostEpOn:    !!looper.isStripStageOn?.('boostEp'),
            boostSatOn:   !!looper.isStripStageOn?.('boostSat'),
            springOn:   !!looper.isStripStageOn?.('spring'),
            delayOn:    !!looper.isStripStageOn?.('delay'),
            reverbOn:   !!looper.isStripStageOn?.('reverb'),
            compOn:     !!looper.isStripStageOn?.('comp'),
            tunerOn:    !!looper.isTunerOn?.(),
            paused:     !!core.isPaused?.(),
            voxMuted:   !!vocoder.isMuted?.(),
            blackoutOn: !!core.isRenderSuspended?.(),
            // Deck (audio-file) — lights the tether's play / rec-arm / mute pads.
            deckReady:   !!filePlayer.isReady?.(),
            deckPlaying: !!filePlayer.isPlaying?.(),
            deckMuted:   !!filePlayer.getMuted?.(),
            deckRecArmed: recWithPlay,
            quale: qualeName,
            qualeId: activeId || '',
            voices: sequencer.getVoices?.() || [],
            grid: model ? { beats: model.beats, steps: model.steps, cycles: model.cycles } : null,
            tapUndoDepth: tapHist.undo,
            tapRedoDepth: tapHist.redo,
            walkOn: !!camWalkOn,
            autoCycleOn: autoCycleSeconds > 0,
            autoPhaseOn: autoPhaseSeconds > 0,
            // Set clock (τ) — whole seconds are plenty for a stage readout.
            tau: Math.floor(chron.getElapsedSec?.() || 0),
            horizonMin: chron.getHorizonMin?.() || 0,
          };
        },
      }, echo));
    } catch (err) { console.error('[qualia] sync init failed:', err); }

    // Stage tab "live" dot — the output / entangle / sync launchers moved out
    // of the topbar into the stage card, so the tab carries their at-a-glance
    // state: lit while the output window is open, a room is live, or this
    // device holds a sync role. Attribute observers only — nothing per frame.
    {
      const stageTab = document.querySelector('.qp-tab[data-card="stage-card"]');
      const out = document.getElementById('btn-output');
      const ent = document.getElementById('entangle-launch');
      const syn = document.getElementById('qsync-launch');
      const paint = () => stageTab?.classList.toggle('live',
        !!out?.classList.contains('active') ||
        ent?.dataset.live === '1' ||
        !!syn?.classList.contains('role-leader') || !!syn?.classList.contains('role-follower'));
      if (stageTab && typeof MutationObserver !== 'undefined') {
        const mo = new MutationObserver(paint);
        for (const el of [out, ent, syn]) if (el) mo.observe(el, { attributes: true, attributeFilter: ['class', 'data-live'] });
      }
      paint();
    }

    // Restore audio source. `withMic` (from the "enable mic" overlay button)
    // forces audio mode to 'all' even if the persisted mode is 'off' — the
    // user explicitly requested mic via the boot overlay. Otherwise replay
    // the persisted mode (which itself decides whether to open the mic).
    if (opts.withMic && audioMode === 'off') audioMode = 'all';
    try {
      await setAudioMode(audioMode);
    } catch (err) {
      // Mic permission denied / no gesture / device gone — fall back to
      // off so the rest of the page stays functional. User can re-enable
      // via the audio button (which runs setAudioMode under a gesture).
      console.warn('[qualia] audio mode init failed; falling back to off:', err);
      audioMode = 'off';
      try { await setAudioMode('off'); } catch {}
    }
    if (stored.poseSource && stored.poseSource !== 'off') {
      poseSelect.value = stored.poseSource;
      poseSelect.dispatchEvent(new Event('change'));
    }
    if (stored.paused) setPaused(true);
    if (stored.zen)    setZen(true);
    // Re-arm phase + cycle timers from the persisted period. setPhasePeriod
    // is idempotent (just kicks the interval off) and handles the n/a
    // guard for quales that lack autoPhase.steps.
    if (autoPhaseSeconds > 0) setPhasePeriod(autoPhaseSeconds);
    if (autoCycleSeconds > 0) setCyclePeriod(autoCycleSeconds);

    // Apply a `#q=…` URL qualem (if any) AFTER the page's own startup so
    // the qualem's choice of activeFxId / audio mode / etc. wins without
    // racing against boot's initial setActive. Decode happened earlier
    // (synchronously when page-init ran) — this just runs the apply.
    await applyPendingUrlQualem();
  }
  startBtn.addEventListener('click', () => boot({ withMic: true }));
  startSilentBtn.addEventListener('click', () => boot({ withMic: false }));

  // Auto-boot for returning users — they've already chosen an audio
  // source, the "enable mic" overlay is just a friction click on every
  // reload. If the browser still requires a user gesture for mic
  // (rare — permission is usually persistent for the origin), the
  // setAudioMode call inside boot will throw and we fall back to
  // 'off'; the user can re-enable via the audio button.
  //
  // First-time visitors (no stored audio prefs) still see the overlay
  // so the very first mic-permission prompt happens after a deliberate
  // user gesture.
  const hasBootedBefore = stored.audioMode != null
                       || typeof stored.audioOn === 'boolean';
  if (hasBootedBefore) {
    boot().catch(err => {
      console.error('[qualia] auto-boot failed:', err);
      // Fall back to revealing the overlay if anything went wrong so
      // the user has a manual entry point.
      overlayUI.classList.remove('hidden');
    });
  }
}
