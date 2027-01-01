// Rig panel — the live performance station. Top level is the live instrument
// "signal" (the page-level input channel: level + mute + an oscilloscope of the
// captured signal, feeding speakers + visualizer + the recordable mix). Built
// on top of it is the "loop" subpanel — a programmable audio source alongside
// Strudel and the sequencer that captures the input, loops it locked to the
// Strudel cycle grid, and plays it back for live performance / screen recording
// as a Reaper-style multi-track list of "take in lanes" waveforms.
//
// The factory is still createLooper(); the loop subpanel's controls keep their
// `looper-*` element ids (this code keys off them), while rig-level chrome
// (signal scope, subpanels) uses `rig-*` ids.
//
// Multi-track: a list of loop tracks, ONE armed at a time. Recording targets
// the armed track (replace). Each track has its own cycles (grid), length,
// stretch (÷2/×2), volume, pan, and mute, mixed independently into one summed
// 'looper' output adopted into audio.js (so the mix feeds reactivity AND the
// recordable screen-recording bus). Capture/playback live in looper-audio.js
// (multi-voice); each row's waveform canvas lives in looper-render.js.
//
// The live input is a page-level concern now (the audio.js 'mic' input
// channel, surfaced here as the "input" row) — it lands on speakers + the
// recording + the visualizer independent of the looper's loop voices.
//
// v2: in-memory only (loops vanish on reload — IndexedDB persistence is a
// later pass), varispeed stretch (pitch shifts with speed; pitch-preserving
// time-stretch is a later pass).

import { createLooperAudio } from './looper-audio.js';
import { STRIP_DEFAULTS, stageLatencySeconds, PEQ_BAND_COUNT, PEQ_TYPES, defaultPeqBands, sanitizePeqBands } from './rig-strip.js';
import { parseAmpModel, isFullRigGearType, calTrimFor, CAL_DEFAULT_INTERFACE_DBU } from './neural-amp-model.js';
import { loadTones, getToneById, getToneByName, addTone, updateTone, removeTone,
         downloadTone, importToneFile } from './tone-presets.js';
import { createLooperRenderer } from './looper-render.js';
import { nextLoopBoundary } from './looper-lock.js';
import { traceWave, idleTrace } from './scope-draw.js';
import { rigColors } from './rig-colors.js';
import * as loopStore from './looper-store.js';
import { wirePicker, getStoredDeviceId } from './devices.js';
import { savePanelPos, restorePanelPos, attachPanelResize, onPanelReset, clearPanelInlineGeometry } from './panel-pos.js';
import { getRaw as lsGet, setRaw as lsSet, clamp01 } from './prefs.js';
import { RIG_LEVEL_MAX } from './limiter.js';

const NS = 'voidstar.qualia.looper';
const PANEL_OPEN_KEY = `${NS}.panelOpen`;
const MASTER_KEY     = `${NS}.master`;     // overall looper output (header slider)
const SYNC_KEY       = `${NS}.sync`;
const GRID_KEY       = `${NS}.grid`;       // default "cycles" (grid) for new tracks
const OFFSET_KEY     = `${NS}.offsetMs`;
const IMMEDIATE_KEY  = `${NS}.immediate`;  // "start now" (drop in mid-cycle) vs wait for boundary
const AUTOLEVEL_KEY  = `${NS}.autoLevel`;  // loop-bus auto trim + limiter (default '1')
const RECNEW_KEY     = `${NS}.recordNewTrack`; // record lands in a fresh track (default '1') vs replaces the armed take
const RETRO_KEY      = `${NS}.retroCycles`;// cycles the retro "grab" captures
const BUFFER_KEY     = `${NS}.buffer`;     // keep the live lookback buffer filling
const SIGLEVEL_KEY   = `${NS}.signalLevel`;// rig signal monitor/mix level
const SIGMUTE_KEY    = `${NS}.signalMuted`;// rig signal mute
const SCOPESOPEN_KEY = `${NS}.scopesOpen`; // in/out scopes visible (collapsible)
const SCOPEGAIN_KEY  = `${NS}.scopeGain`;  // scope DISPLAY gain (visual only, not audio)
const RIG_MUTE_KEY   = `${NS}.rigMuted`;  // rig master mute (signal + loops)
const RIG_LEVEL_KEY  = `${NS}.rigLevel`;  // rig master output level
const RIG_LIMITER_KEY = `${NS}.rigLimiter`; // rig master brickwall limiter (signal + loops)
const CHANNELS_KEY   = `${NS}.channels`;   // input: 'mono' | 'stereo' | 'left' | 'right'
const SENSE_KEY      = `${NS}.pedalSense`;   // pedal sense (pilot tone through a real volume pedal) — hardware, like the interface level
const IFACEDBU_KEY   = `${NS}.interfaceDbu`; // interface instrument-input level (dBu @ 0 dBFS) for NAM input calibration
// Input channel modes, in click-cycle order. 'left'/'right' take one channel
// of a stereo interface (labelled ch 1 / ch 2) so a 2-input device can split
// between subsystems — rig on input 1, vox mic on input 2.
const CHANNEL_MODES = ['mono', 'stereo', 'left', 'right'];
const CHANNEL_LABELS = { mono: 'mono', stereo: 'stereo', left: 'ch 1', right: 'ch 2' };
const STRIP_KEY      = `${NS}.strip`;      // channel strip config (JSON)
const BOOSTSPLIT_KEY = `${NS}.boostSplit`; // set once the strip config is migrated to independent boost pedals
const MINI_KEY       = `${NS}.mini`;       // rig panel mini (pedalboard) mode
const GHOST_KEY      = `${NS}.ghost`;      // rig panel ghost (chrome-free) layer
const STRIPOPEN_KEY  = `${NS}.stripOpen`;  // strip sections visible (drive/tone/space/utility)
const STRIPCOLLAPSE_KEY = `${NS}.stripCollapsed`; // legacy whole-strip collapse — seeds the per-zone defaults
// Per-zone collapse — drive / tone / space each persist their own state.
const ZONECOLLAPSE_KEYS = {
  drive: `${NS}.driveCollapsed`,
  tone:  `${NS}.toneCollapsed`,
  space: `${NS}.spaceCollapsed`,
};
const STRIPFOLD_KEY  = `${NS}.stripFolded`; // `strip` header tab folded (all four zones hidden)
const STRIPUTIL_KEY  = `${NS}.stripUtilOpen`; // utility section (geq/comp/hpf/gate/peq/pan) expanded
const LOOPOPEN_KEY     = `${NS}.loopOpen`;      // loop section visible
const FREEZECFG_KEY    = `${NS}.freezeCfgOpen`; // freeze settings drawer visible
const LOOPCOLLAPSE_KEY = `${NS}.loopCollapsed`; // looper tracks collapsed
const RECDELAY_KEY   = `${NS}.recDelaySec`;  // free-run record: count-in delay before IN (0 = off)
const RECCOUNTIN_KEY = `${NS}.recCountIn`;   // audible pulses during that delay
const RECTRANSIENT_KEY = `${NS}.recTransient`; // free-run record: IN lands on the first transient
const FREEZE_KEY     = `${NS}.freeze`;     // freeze pad settings {level,grainSec,releaseSec}
const TUNER_KEY      = `${NS}.tuner`;      // tuner enabled
const TUNERMUTE_KEY  = `${NS}.tunerMute`; // mute rig signal while tuner is on
const TEMPER_KEY     = `${NS}.temperament`;// 'et' | 'custom'
const CUSTOMCENTS_KEY = `${NS}.customCents`;// custom temperament: int cents[12]
const REFPITCH_KEY   = `${NS}.refPitch`;   // tuner reference A (Hz)
const TUNERMODE_KEY  = `${NS}.tunerMode`;  // 'mono' | 'chord' | 'strings'
const TUNERCHORD_KEY = `${NS}.tunerChord`; // polytuner chord: {root:pc, quality}
const TUNERSTRINGS_KEY = `${NS}.tunerStrings`; // polytuner string set id
const TUNERKEY_KEY   = `${NS}.tunerKey`;   // strings mode: whole-set transpose (semitones, 0 = E std, -1 = Eb, -2 = D…)
const TUNERDROP_KEY  = `${NS}.tunerDrop`;  // strings mode: drop the lowest string a whole step (drop D)
const TUNERRANGE_KEY = `${NS}.tunerRange`; // mono detection range: 'steel'|'gtr'|'bass'|'wide'
const TUNERPRESETS_KEY = `${NS}.tunerPresets`; // saved tuner setups: [{id,name,temperament,cents,refPitch}]
const CABNAME_KEY    = `${NS}.cabName`;     // loaded cab IR filename (display)
const CAB_IR_ID      = 'cabIR';            // legacy single-IR misc key (migrated → library)
const CABLIB_KEY     = `${NS}.cabLib`;      // saved cab IR library index: [{ id, name }]
const CABCUR_KEY     = `${NS}.cabCur`;      // misc id of the currently-loaded cab IR
const AMPNAME_KEY    = `${NS}.ampName`;     // loaded neural amp model name (display)
const AMP_MODEL_ID   = 'ampModel';         // legacy single-model misc key (migrated → library)
const AMPLIB_KEY     = `${NS}.ampLib`;      // saved amp model library index: [{ id, name }]
const AMPCUR_KEY     = `${NS}.ampCur`;      // misc id of the currently-loaded amp model
const LIB_MAX        = 24;                  // cap on saved files per library
const AMPTONE_KEY    = `${NS}.ampTones`;    // per-amp remembered tone slice: { ampId: {strip:{amp,eq,cab}, cabFile} }
// The tone cluster — the stages a "tone" couples (see the tone layer below).
const TONE_STAGES    = ['amp', 'eq', 'cab'];
const INPUT_DEFAULT  = 0.7;
// The boost pedals, in chain order — each its own stage, independent of solo.
const BOOST_VOICES   = ['boostSat', 'boostMid', 'boostBloom', 'boostEp'];                // double-click-reset target for the input fader

// Channel strip UI schema — stages + params, listed in audio-chain order (the
// audio side lives in rig-strip.js; STRIP_DEFAULTS supplies initial values).
// `group`/`cluster` control only UI placement (the audio graph order is fixed
// in rig-strip.js):
//   'main' → the zone section named by `cluster` — drive (earth · metal) ·
//            tone (amp · eq · cab) · space (spring · delay · reverb)
//   'util' → the "utility" section (geq · comp · hpf · gate · peq · pan), out
//            of the way until needed
//   'sub'  → not a board of its own: rendered INSIDE the box named by
//            `parent`. The per-pedal noise gates are part of their pedal (they
//            only run while it's engaged), so that's where they live.
// `chip` is the short label used in a collapsed section's header toggle row.
const STRIP_SCHEMA = [
  // trim — input gain, the very front of the strip. The drives' level
  // matching and the gate thresholds assume a reference playing level, so a
  // source that arrives low (a volume pedal ahead of the interface, parked at
  // half) is made up here, once, instead of on every stage's own knob.
  { id: 'trim',   name: 'input trim', group: 'util', toggle: false, params: [
    { id: 'gain', label: 'gain', min: -12, max: 24, step: 0.5, fmt: v => `${v > 0 ? '+' : ''}${(+v).toFixed(1)}dB` },
  ] },
  // geq — GE-7-voiced 7-band graphic EQ (front of chain: shapes the raw
  // instrument before comp + drives).
  { id: 'geq',    name: 'geq',    group: 'util', toggle: true,  params: [
    { id: 'b100',  label: '100',  min: -15, max: 15, step: 0.5, fmt: v => `${(+v).toFixed(1)}` },
    { id: 'b200',  label: '200',  min: -15, max: 15, step: 0.5, fmt: v => `${(+v).toFixed(1)}` },
    { id: 'b400',  label: '400',  min: -15, max: 15, step: 0.5, fmt: v => `${(+v).toFixed(1)}` },
    { id: 'b800',  label: '800',  min: -15, max: 15, step: 0.5, fmt: v => `${(+v).toFixed(1)}` },
    { id: 'b1600', label: '1.6k', min: -15, max: 15, step: 0.5, fmt: v => `${(+v).toFixed(1)}` },
    { id: 'b3200', label: '3.2k', min: -15, max: 15, step: 0.5, fmt: v => `${(+v).toFixed(1)}` },
    { id: 'b6400', label: '6.4k', min: -15, max: 15, step: 0.5, fmt: v => `${(+v).toFixed(1)}` },
    { id: 'level', label: 'lvl',  min: -15, max: 15, step: 0.5, fmt: v => `${(+v).toFixed(1)}` },
  ] },
  // octave — polyphonic OC-5 Poly / POG-style octave (worklets/octave.js).
  // Audio position: right after the geq, ahead of comp + drives, so the sub
  // voice runs through the drives and amp like the dry note. On screen it
  // leads the drive zone. Voice knobs at ~0.67 are unity; `range` is the
  // highest note that still gets octaved (full = all notes).
  { id: 'octave', name: 'octave', chip: 'oct', group: 'main', cluster: 'drive', toggle: true, params: [
    { id: 'direct', label: 'dry',  min: 0, max: 1, step: 0.01 },
    { id: 'sub1',   label: '−1',   min: 0, max: 1, step: 0.01 },
    { id: 'sub2',   label: '−2',   min: 0, max: 1, step: 0.01 },
    { id: 'up',     label: '+1',   min: 0, max: 1, step: 0.01 },
    { id: 'range',  label: 'rng',  min: 0, max: 1, step: 0.01, fmt: v => (v >= 0.999 ? 'all' : `${Math.round(80 * Math.pow(30, v))}Hz`) },
    { id: 'tone',   label: 'tone', min: 0, max: 1, step: 0.01, fmt: v => `${(250 * Math.pow(24, v) / 1000).toFixed(1)}k` },
  ] },
  { id: 'comp',   name: 'comp',   group: 'util', toggle: true,  params: [{ id: 'threshold', label: 'thr', min: -60, max: 0, step: 1, fmt: v => `${v|0}dB` }, { id: 'ratio', label: 'rat', min: 1, max: 20, step: 0.5, fmt: v => `${(+v).toFixed(1)}:1` }, { id: 'attack', label: 'atk', min: 0, max: 0.1, step: 0.001, fmt: v => `${Math.round(v*1000)}ms` }, { id: 'release', label: 'rel', min: 0.01, max: 1, step: 0.01, fmt: v => `${Math.round(v*1000)}ms` }, { id: 'makeup', label: 'mkup', min: 0, max: 18, step: 0.5, fmt: v => `+${(+v).toFixed(1)}dB` }] },
  { id: 'earth',  name: 'earth',  group: 'main', cluster: 'drive', toggle: true, sub: ['earthGate'], params: [
    { id: 'drive', label: 'gain', min: 0, max: 1, step: 0.01 },
    { id: 'tone', label: 'tone', min: 0, max: 1, step: 0.01 },
    { id: 'level', label: 'lvl', min: 0, max: 1, step: 0.01 },
  ] },
  // Per-pedal noise gates — each drive is its own noise source with its own
  // floor, so they get separate instances rather than one shared setting (see
  // STRIP_DEFAULTS for the voicing rationale). Each sits immediately after its
  // pedal in the audio chain and only runs while that pedal is engaged — so on
  // screen it's a section INSIDE that pedal's box, not a pedal beside it.
  { id: 'earthGate', name: 'gate', chip: 'e·gate', group: 'sub', parent: 'earth', toggle: true, params: [
    { id: 'thresh',  label: 'thr', min: 0, max: 1, step: 0.01 },
    { id: 'release', label: 'rel', min: 0, max: 1, step: 0.01 },
  ] },
  { id: 'metal',  name: 'metal',  group: 'main', cluster: 'drive', toggle: true, sub: ['metalGate'], params: [
    { id: 'drive', label: 'gain', min: 0, max: 1, step: 0.01 },
    { id: 'low', label: 'low', min: -15, max: 15, step: 0.5, fmt: v => `${(+v).toFixed(1)}` },
    { id: 'mid', label: 'mid', min: -15, max: 15, step: 0.5, fmt: v => `${(+v).toFixed(1)}` },
    { id: 'midFreq', label: 'mFq', min: 200, max: 5000, step: 10, fmt: v => `${v|0}Hz` },
    { id: 'high', label: 'high', min: -15, max: 15, step: 0.5, fmt: v => `${(+v).toFixed(1)}` },
    { id: 'level', label: 'lvl', min: 0, max: 1, step: 0.01 },
  ] },
  { id: 'metalGate', name: 'gate', chip: 'm·gate', group: 'sub', parent: 'metal', toggle: true, params: [
    { id: 'thresh',  label: 'thr', min: 0, max: 1, step: 0.01 },
    { id: 'release', label: 'rel', min: 0, max: 1, step: 0.01 },
  ] },
  // vol — virtual volume pedal, AFTER the drives and before the boosts / amp
  // (the analog steel-board spot: guitar → drives → volume → fx → amp). Meant
  // for an expression pedal over MIDI (CC11); the slider mirrors it.
  { id: 'vol',    name: 'volume pedal', group: 'util', toggle: false, params: [
    { id: 'level', label: 'vol', min: 0, max: 1, step: 0.01 },
  ] },
  // boost — the SOLO switch: lifts the dry level by `lift` dB ahead of the
  // time fx and adds `delay` to the delay send while on. The four boost
  // pedals after it (sat · mid · bloom · ep, pre-amp, in that chain order —
  // rig-strip.js) are each their own stage and chip, independent of solo, so
  // any combination works.
  { id: 'boost',  name: 'solo', chip: 'solo', group: 'main', cluster: 'drive', toggle: true, params: [
    { id: 'lift',  label: 'lift', min: 0, max: 6, step: 0.5, fmt: v => `+${(+v).toFixed(1)}dB` },
    { id: 'delay', label: 'dly+', min: 0, max: 0.5, step: 0.01 },
  ] },
  { id: 'boostSat', name: 'saturate', chip: 'sat', group: 'main', cluster: 'drive', toggle: true, params: [
    { id: 'amount', label: 'amt', min: 0, max: 1, step: 0.01 },
    { id: 'mix',    label: 'mix', min: 0, max: 1, step: 0.01 },
    { id: 'level',  label: 'lvl', min: 0, max: 1, step: 0.01 },
  ] },
  { id: 'boostMid', name: 'mid push', chip: 'mid', group: 'main', cluster: 'drive', toggle: true, params: [
    { id: 'drive', label: 'drv',  min: 0, max: 1, step: 0.01 },
    { id: 'tone',  label: 'tone', min: 0, max: 1, step: 0.01 },
    { id: 'level', label: 'lvl',  min: 0, max: 1, step: 0.01 },
  ] },
  { id: 'boostBloom', name: 'bloom', chip: 'bloom', group: 'main', cluster: 'drive', toggle: true, params: [
    { id: 'gain', label: 'gain', min: 0, max: 1, step: 0.01, fmt: v => `+${Math.round(v * 20)}dB` },
    { id: 'body', label: 'body', min: 0, max: 1, step: 0.01 },
  ] },
  { id: 'boostEp', name: 'ep clean', chip: 'ep', group: 'main', cluster: 'drive', toggle: true, params: [
    { id: 'gain',   label: 'gain', min: 0, max: 1, step: 0.01, fmt: v => `+${Math.round(v * 20)}dB` },
    { id: 'bass',   label: 'bass', min: 0, max: 1, step: 0.01 },
    { id: 'bright', label: 'brt',  min: 0, max: 1, step: 0.01 },
  ] },
  // spring — the pre-amp tank (a Twin's own reverb sits in front of its power
  // section). Audio position is between the drives and the amp; on screen it
  // leads the space zone, beside the other time fx. See rig-strip.js.
  { id: 'spring', name: 'spring', group: 'main', cluster: 'space', toggle: true, params: [
    { id: 'dwell', label: 'dwl', min: 0, max: 1, step: 0.01 },
    { id: 'decay', label: 'dec', min: 0.5, max: 5, step: 0.1, fmt: v => `${(+v).toFixed(1)}s` },
    { id: 'tone',  label: 'tone', min: 0, max: 1, step: 0.01 },
    { id: 'mix',   label: 'mix', min: 0, max: 1, step: 0.01 },
  ] },
  { id: 'amp',    name: 'amp',    group: 'main', cluster: 'tone', toggle: true,  ampLoader: true, params: [{ id: 'gain', label: 'gain', min: 0, max: 4, step: 0.01 }, { id: 'mix', label: 'mix', min: 0, max: 1, step: 0.01 }, { id: 'level', label: 'lvl', min: 0, max: 2, step: 0.01 }] },
  { id: 'eq',     name: 'eq',     group: 'main', cluster: 'tone', toggle: true,  params: [{ id: 'low', label: 'lo', min: -15, max: 15, step: 0.5, fmt: v => `${(+v).toFixed(1)}` }, { id: 'mid', label: 'mid', min: -15, max: 15, step: 0.5, fmt: v => `${(+v).toFixed(1)}` }, { id: 'high', label: 'hi', min: -15, max: 15, step: 0.5, fmt: v => `${(+v).toFixed(1)}` }] },
  { id: 'cab',    name: 'cab',    group: 'main', cluster: 'tone', toggle: true,  loader: true, params: [{ id: 'mix', label: 'mix', min: 0, max: 1, step: 0.01 }, { id: 'level', label: 'lvl', min: 0, max: 2, step: 0.01 }] },
  { id: 'hpf',    name: 'hpf',    group: 'util', toggle: true,  params: [{ id: 'freq', label: 'freq', min: 20, max: 400, step: 1, fmt: v => `${v|0}Hz` }] },
  // gate — the strip-wide noise gate: a VCA after the post-cab HPF, catching
  // every upstream hiss source at once (including the amp capture's idle
  // noise, which the per-pedal gates sit in front of). Keyed by an envelope
  // follower on the CLEAN strip input (post-distortion detection can't tell
  // hiss from signal), so closing never chops the delay/reverb tails. It's the
  // whole-strip housekeeping gate — set once for the rig's noise floor and
  // left alone — so it sits in the utility drawer next to the HPF it follows,
  // while the drives keep their own per-pedal gates.
  { id: 'gate',   name: 'gate',   group: 'util', toggle: true, params: [
    { id: 'thresh',  label: 'thr', min: 0, max: 1, step: 0.01 },
    { id: 'release', label: 'rel', min: 0, max: 1, step: 0.01 },
  ] },
  { id: 'delay',  name: 'delay',  group: 'main', cluster: 'space', toggle: true,  params: [{ id: 'time', label: 'time', min: 0.02, max: 1.2, step: 0.01, fmt: v => `${Math.round(v*1000)}ms` }, { id: 'feedback', label: 'fb', min: 0, max: 0.95, step: 0.01 }, { id: 'mix', label: 'mix', min: 0, max: 1, step: 0.01 }] },
  { id: 'reverb', name: 'reverb', group: 'main', cluster: 'space', toggle: true,  params: [{ id: 'decay', label: 'dec', min: 0.1, max: 6, step: 0.1, fmt: v => `${(+v).toFixed(1)}s` }, { id: 'mix', label: 'mix', min: 0, max: 1, step: 0.01 }] },
  // peq — ReaEQ-style parametric EQ (output end: surgical fixes on the full
  // wet signal); fully custom editor (canvas + band controls), so no schema
  // params — see buildPeqEditor().
  { id: 'peq',    name: 'peq',    group: 'util', toggle: true,  peq: true, params: [] },
  { id: 'pan',    name: 'pan',    group: 'util', toggle: false, params: [{ id: 'pan', label: 'pan', min: -1, max: 1, step: 0.02, fmt: v => v == 0 ? 'C' : (v < 0 ? `L${Math.round(-v*100)}` : `R${Math.round(v*100)}`) }] },
];

// The three main-stage zones (`cluster` in the schema) are each a top-level
// collapsible section in the markup: #rig-drive / #rig-tone / #rig-space,
// with #rig-util alongside for the util group.


const num01 = (raw, dflt) => { const v = parseFloat(raw); return Number.isFinite(v) ? Math.max(0, Math.min(1, v)) : dflt; };
// Rig master runs past unity into boost territory — clamped to RIG_LEVEL_MAX
// (limiter.js), not 1.
const clampRig = (v) => Math.max(0, Math.min(RIG_LEVEL_MAX, Number(v) || 0));
const numRig = (raw, dflt) => { const v = parseFloat(raw); return Number.isFinite(v) ? Math.max(0, Math.min(RIG_LEVEL_MAX, v)) : dflt; };
// clamp01, lsGet (getRaw), lsSet (setRaw) now come from ./prefs.js — see imports.

// Custom temperament = 12 integer cent offsets (C..B), persisted as JSON.
function loadCustomCents() {
  const out = new Array(12).fill(0);
  try {
    const raw = localStorage.getItem(CUSTOMCENTS_KEY);
    if (raw) { const a = JSON.parse(raw); if (Array.isArray(a)) for (let i = 0; i < 12; i++) out[i] = Math.max(-50, Math.min(50, Math.round(+a[i] || 0))); }
  } catch {}
  return out;
}
// Saved tuner setups (temperament + custom cents + ref pitch) — the tuning of
// the INSTRUMENT in your hands, so they live outside the qualem system (see
// getConfig) and persist as their own named-preset library.
function sanitizeTunerPreset(p) {
  if (!p || typeof p !== 'object' || typeof p.name !== 'string' || !p.name.trim()) return null;
  const cents = new Array(12).fill(0);
  if (Array.isArray(p.cents)) for (let i = 0; i < 12; i++) cents[i] = Math.max(-50, Math.min(50, Math.round(+p.cents[i] || 0)));
  const ref = parseFloat(p.refPitch);
  return {
    id: typeof p.id === 'string' && p.id ? p.id : nextTrackId(),
    name: p.name.trim(),
    temperament: p.temperament === 'custom' ? 'custom' : 'et',
    cents,
    refPitch: Number.isFinite(ref) ? Math.max(400, Math.min(480, Math.round(ref * 10) / 10)) : 440,
  };
}
function loadTunerPresets() {
  try {
    const raw = localStorage.getItem(TUNERPRESETS_KEY);
    if (raw) {
      const a = JSON.parse(raw);
      if (Array.isArray(a)) return a.map(sanitizeTunerPreset).filter(Boolean);
    }
  } catch {}
  return [];
}
// Polytuner chord selection (chord mode) — persisted root pitch-class + quality.
function loadTunerChord() {
  const out = { root: 4, quality: 'maj' };   // E major — the pedal-steel home chord
  try {
    const raw = localStorage.getItem(TUNERCHORD_KEY);
    if (raw) { const o = JSON.parse(raw); if (o && typeof o === 'object') {
      if (Number.isFinite(+o.root)) out.root = ((Math.round(+o.root) % 12) + 12) % 12;
      if (typeof o.quality === 'string') out.quality = o.quality;
    } }
  } catch {}
  return out;
}

// A fresh strip config at unity defaults (all effects off). The peq bands
// array is re-materialized (the stage spreads are shallow) so callers can
// mutate bands without corrupting STRIP_DEFAULTS — which would silently break
// reset.
function loadDefaultStrip() {
  const base = {};
  for (const k of Object.keys(STRIP_DEFAULTS)) base[k] = { ...STRIP_DEFAULTS[k] };
  base.peq.bands = defaultPeqBands();
  return base;
}
// Strip config = unity defaults deep-merged with any persisted JSON.
function loadStripConfig() {
  const base = loadDefaultStrip();
  try {
    const raw = localStorage.getItem(STRIP_KEY);
    if (raw) {
      const o = JSON.parse(raw);
      // Migrate old single-drive config to earth/metal
      if (o && o.drive && !o.earth && !o.metal) {
        const d = o.drive;
        if (d.model === 'metal') {
          Object.assign(base.metal, d, { on: d.on });
          delete base.metal.model; delete base.metal.tone;
        } else {
          Object.assign(base.earth, d, { on: d.on });
          delete base.earth.model; delete base.earth.low; delete base.earth.mid;
          delete base.earth.midFreq; delete base.earth.high;
        }
      }
      // Boost pedals used to be solo voices (only sounding while solo was
      // on). Now they're independent: carry over only the ones that were
      // actually sounding, so an old config doesn't come back louder.
      if (o && o.boost && !localStorage.getItem(BOOSTSPLIT_KEY)) {
        for (const v of BOOST_VOICES) if (o[v] && !o.boost.on) o[v].on = false;
        if (!o.boostEp) o.boostEp = { on: !!o.boost.on };   // old default was EP on
      }
      for (const k of Object.keys(base)) if (o && o[k]) Object.assign(base[k], o[k]);
    }
  } catch {}
  try { localStorage.setItem(BOOSTSPLIT_KEY, '1'); } catch {}
  base.peq.bands = sanitizePeqBands(base.peq.bands);
  return base;
}

let _trackSeq = 0;
function nextTrackId() { return `t${Date.now().toString(36)}${(_trackSeq++).toString(36)}`; }
function fmtLen(v) { return v === 0.5 ? '0.5' : String(v); }

// ── DOM builders (stateless; shared by the global props row + track rows) ───
function mkLabel(text) { const sp = document.createElement('span'); sp.className = 'seq-prop-label'; sp.textContent = text; return sp; }
function mk(label, child, title) {
  const w = document.createElement('label');
  w.className = 'seq-prop';
  w.append(mkLabel(label), child);
  if (title) w.title = title;
  return w;
}
function numInput(value, min, max, step, wide) {
  const i = document.createElement('input');
  i.type = 'number'; i.step = String(step); i.min = String(min); i.max = String(max);
  i.value = String(value); i.className = 'seq-num' + (wide ? ' seq-num-wide' : '');
  return i;
}
function miniBtn(txt, fn, title) {
  const b = document.createElement('button');
  b.type = 'button'; b.className = 'ctrl-btn seq-num-step';
  b.textContent = txt; if (title) b.title = title;
  b.addEventListener('click', (e) => { e.preventDefault(); fn(); });
  return b;
}
function stepper(input, eventName, bumpFn) {
  const wrap = document.createElement('span');
  wrap.className = 'seq-num-wrap';
  const step = parseFloat(input.step) || 1;
  const min  = input.min !== '' ? parseFloat(input.min) : -Infinity;
  const max  = input.max !== '' ? parseFloat(input.max) : Infinity;
  const isInt = Number.isInteger(step);
  const decimals = isInt ? 0 : Math.max(0, (String(step).split('.')[1] || '').length);
  const bump = bumpFn || ((delta) => {
    const cur = parseFloat(input.value);
    const base = Number.isFinite(cur) ? cur : (Number.isFinite(min) ? min : 0);
    let next = Math.min(max, Math.max(min, base + delta * step));
    input.value = isInt ? String(Math.round(next)) : next.toFixed(decimals);
    input.dispatchEvent(new Event(eventName, { bubbles: true }));
  });
  wrap.append(miniBtn('−', () => bump(-1), 'Decrease'), input, miniBtn('+', () => bump(+1), 'Increase'));
  return wrap;
}
function volSlider(value, onInput, title, def) {
  const sl = document.createElement('input');
  sl.type = 'range'; sl.min = '0'; sl.max = '1'; sl.step = '0.01';
  // The `value` attribute is the defaultValue used by double-click-to-reset.
  if (def != null) sl.setAttribute('value', String(def));
  sl.value = String(value); sl.className = 'panel-gain-slider';
  if (title) sl.title = title;
  sl.addEventListener('input', () => onInput(sl.value));
  return sl;
}

// Per-track pan: −1 … +1, detent at centre so a drag can land on 0 without
// a double-click. Shares the volume fader's look (panel-gain-slider).
const clampPan = (v) => Math.max(-1, Math.min(1, Number(v) || 0));
function panTitle(p) {
  const v = Math.round(clampPan(p) * 100);
  const where = v === 0 ? 'C' : (v < 0 ? `L${-v}` : `R${v}`);
  return `Track pan: ${where} (double-click to centre)`;
}
function panSlider(value, onInput) {
  const sl = document.createElement('input');
  sl.type = 'range'; sl.min = '-1'; sl.max = '1'; sl.step = '0.01';
  sl.setAttribute('value', '0');                    // double-click resets to centre
  sl.value = String(clampPan(value));
  sl.className = 'panel-gain-slider looper-pan-slider';
  sl.title = panTitle(value);
  sl.addEventListener('input', () => {
    let v = parseFloat(sl.value);
    if (Math.abs(v) < 0.04) { v = 0; sl.value = '0'; }
    onInput(v);
  });
  return sl;
}

export function createLooper({ audio, syncStrudel } = {}) {
  const panel       = document.getElementById('looper-panel');
  const propsEl     = document.getElementById('looper-props');
  const tracksEl    = document.getElementById('looper-tracks');
  const status      = document.getElementById('looper-status');
  const inputSelect = document.getElementById('looper-input');
  const signalCtrls = document.getElementById('rig-input-controls');
  const signalStat  = document.getElementById('rig-signal-status');
  const sigStateBtn = document.getElementById('rig-sig-state');
  const btnChannels = document.getElementById('btn-rig-channels');
  const ifaceDbuEl  = document.getElementById('rig-iface-dbu');
  const senseBtn = document.getElementById('btn-rig-sense'), senseCalBtn = document.getElementById('btn-rig-sense-cal');
  const senseOutEl = document.getElementById('rig-sense-out'), senseInEl = document.getElementById('rig-sense-in');
  const senseInfoEl = document.getElementById('rig-sense-info');
  const senseFreqEl = document.getElementById('rig-sense-freq'), senseLevelEl = document.getElementById('rig-sense-level');
  const scopeCanvas = document.getElementById('rig-scope');
  const scopeOutCanvas = document.getElementById('rig-scope-out');
  const scopesWrap  = document.getElementById('rig-scopes');
  const btnScopeCollapse = document.getElementById('btn-rig-scope-collapse');
  const btnStrip    = document.getElementById('btn-rig-strip');
  const btnTuner    = document.getElementById('btn-rig-tuner');
  const btnFreeze   = document.getElementById('btn-rig-freeze');
  const btnFreezeCfg = document.getElementById('btn-rig-freeze-cfg');
  const freezeCfgEl = document.getElementById('rig-freeze-cfg');
  const freezeLevelEl = document.getElementById('freeze-level');
  const freezeGrainEl = document.getElementById('freeze-grain');
  const freezeReleaseEl = document.getElementById('freeze-release');
  const btnFreezePop = document.getElementById('btn-freeze-pop');
  const btnFreezeRegrab = document.getElementById('btn-freeze-regrab');
  const btnFreezeClear = document.getElementById('btn-freeze-clear');
  const rigSectionsEl = document.getElementById('rig-sections');
  // The strip's `strip` header tab + its four sections (drive/tone/space zones
  // + utility).
  const stripHeadSection = document.getElementById('rig-strip');
  const btnStripCollapse = document.getElementById('btn-rig-strip-collapse');
  const zoneSections = {
    drive: document.getElementById('rig-drive'),
    tone:  document.getElementById('rig-tone'),
    space: document.getElementById('rig-space'),
    util:  document.getElementById('rig-util'),
  };
  // Per-section header toggle rows — a collapsed section's stage on/off
  // buttons live here (see buildHeadToggles).
  const headToggleEls = {
    strip: document.getElementById('rig-strip-toggles'),
    drive: document.getElementById('rig-drive-toggles'),
    tone:  document.getElementById('rig-tone-toggles'),
    space: document.getElementById('rig-space-toggles'),
    util:  document.getElementById('rig-util-toggles'),
  };
  const zoneBodies = {
    drive: document.getElementById('rig-drive-body'),
    tone:  document.getElementById('rig-tone-body'),
    space: document.getElementById('rig-space-body'),
  };
  const zoneChevrons = {
    drive: document.getElementById('btn-rig-drive-collapse'),
    tone:  document.getElementById('btn-rig-tone-collapse'),
    space: document.getElementById('btn-rig-space-collapse'),
  };
  const stripUtilBody = document.getElementById('rig-strip-util-body');
  const btnStripUtil  = document.getElementById('btn-rig-strip-util');
  const btnStripReset = document.getElementById('btn-rig-strip-reset');
  const latencyEl   = document.getElementById('rig-latency');
  const rigLoopSection = document.getElementById('rig-loop');
  const looperBody  = document.getElementById('looper-body');
  const btnLoop         = document.getElementById('btn-rig-loop');
  const btnLoopCollapse = document.getElementById('btn-rig-loop-collapse');
  const tunerEl     = document.getElementById('rig-tuner');
  const temperEl    = document.getElementById('rig-temper');
  const btnRigPlay  = document.getElementById('btn-rig-play');
  const btnRigStop  = document.getElementById('btn-rig-stop');
  const btnRigMute  = document.getElementById('btn-rig-master-mute');
  const rigMasterGain = document.getElementById('rig-master-gain');
  const rigSignalEl = document.getElementById('rig-signal');
  const miniEl      = document.getElementById('rig-mini');
  const btnMini     = document.getElementById('btn-rig-mini');
  const btnGhost    = document.getElementById('btn-rig-ghost');
  const btnToggle   = document.getElementById('btn-looper');
  const btnRecord   = document.getElementById('btn-looper-record');
  const btnRetro    = document.getElementById('btn-looper-retro');
  const bufferBtn   = document.getElementById('btn-rig-buffer');
  const btnPlay     = document.getElementById('btn-looper-play');
  const btnStop     = document.getElementById('btn-looper-stop');
  const btnMute     = document.getElementById('btn-looper-mute');
  const elGain      = document.getElementById('looper-gain');
  const btnSync     = document.getElementById('btn-looper-sync');
  const btnDelete   = document.getElementById('btn-looper-delete');
  const btnClose    = document.getElementById('btn-looper-close');

  const wasOpenLastSession = lsGet(PANEL_OPEN_KEY, '0') === '1';
  const defaultGrid = Math.max(1, Math.min(16, parseInt(lsGet(GRID_KEY, lsGet(`${NS}.metacycle`, '1')), 10) || 1));

  // Live model. `track` became `tracks[]` + an armed id in v2.
  const model = {
    syncStrudel: lsGet(SYNC_KEY, '1') !== '0',
    immediate: lsGet(IMMEDIATE_KEY, '0') === '1',   // "start now" vs wait for boundary
    autoLevel: lsGet(AUTOLEVEL_KEY, '1') !== '0',   // loop-bus auto trim + limiter (looper-level.js)
    recordNewTrack: lsGet(RECNEW_KEY, '1') !== '0', // record lands in a fresh track (default) vs replaces the armed take
    cps: 0.5,                       // used when sync is off / Strudel idle
    offsetMs: (() => { const v = parseInt(lsGet(OFFSET_KEY, '0'), 10); return Number.isFinite(v) ? Math.max(-200, Math.min(500, v)) : 0; })(),
    master:   num01(lsGet(MASTER_KEY, '0.9'), 0.9),   // overall looper output
    retroCycles: (() => { const v = parseInt(lsGet(RETRO_KEY, '8'), 10); return Number.isFinite(v) ? Math.max(1, Math.min(64, v)) : 8; })(),
    bufferOn: lsGet(BUFFER_KEY, '0') === '1',          // live lookback running
    rigMuted: lsGet(RIG_MUTE_KEY, '0') === '1',         // rig master mute
    rigLevel: numRig(lsGet(RIG_LEVEL_KEY, '1'), 1.0),  // rig master output level (0..RIG_LEVEL_MAX)
    rigLimiter: lsGet(RIG_LIMITER_KEY, '1') !== '0',   // rig master brickwall limiter (on by default)
    signalLevel: num01(lsGet(SIGLEVEL_KEY, '0'), 0),   // rig signal monitor/mix level
    signalMuted: lsGet(SIGMUTE_KEY, '0') === '1',      // rig signal mute
    scopesOpen: lsGet(SCOPESOPEN_KEY, '0') === '1',    // in/out scopes visible (default collapsed to save room)
    scopeGain: (() => { const v = parseFloat(lsGet(SCOPEGAIN_KEY, '1.8')); return Number.isFinite(v) ? Math.max(0.5, Math.min(6, v)) : 1.8; })(),  // visual-only display gain (scopes are short now)
    channels: (() => { const v = lsGet(CHANNELS_KEY, 'mono'); return CHANNEL_MODES.includes(v) ? v : 'mono'; })(),
    interfaceDbu: (() => { const v = parseFloat(lsGet(IFACEDBU_KEY, String(CAL_DEFAULT_INTERFACE_DBU))); return Number.isFinite(v) ? Math.max(-20, Math.min(30, v)) : CAL_DEFAULT_INTERFACE_DBU; })(),
    strip: loadStripConfig(),                          // channel strip config
    mini: lsGet(MINI_KEY, '0') === '1',                // pedalboard (mini) mode
    ghost: lsGet(GHOST_KEY, '0') === '1',              // chrome-free ghost layer
    stripOpen: lsGet(STRIPOPEN_KEY, '0') === '1',
    // Per-zone collapse (drive/tone/space) — seeded from the legacy whole-strip
    // key so an old "strip collapsed" pref carries over to all three.
    zoneCollapsed: (() => {
      const legacy = lsGet(STRIPCOLLAPSE_KEY, '0');
      const o = {};
      for (const z of Object.keys(ZONECOLLAPSE_KEYS)) o[z] = lsGet(ZONECOLLAPSE_KEYS[z], legacy) === '1';
      return o;
    })(),
    stripFolded: lsGet(STRIPFOLD_KEY, '0') === '1',    // `strip` header tab folded (zones hidden)
    stripUtilOpen: lsGet(STRIPUTIL_KEY, '0') === '1',  // utility section (default tucked away)
    loopOpen: lsGet(LOOPOPEN_KEY, '1') !== '0',              // loop section visible
    loopCollapsed: lsGet(LOOPCOLLAPSE_KEY, '0') === '1',
    freezeCfgOpen: lsGet(FREEZECFG_KEY, '0') === '1',        // freeze settings drawer
    // Free-run record arming (ignored while synced to Strudel — the cycle grid
    // owns the IN point then). Hands are on the steel, not the keyboard.
    recDelaySec: (() => { const v = parseFloat(lsGet(RECDELAY_KEY, '0')); return Number.isFinite(v) ? Math.max(0, Math.min(8, v)) : 0; })(),
    recCountIn: lsGet(RECCOUNTIN_KEY, '1') !== '0',    // audible pulses through the delay
    recTransient: lsGet(RECTRANSIENT_KEY, '0') === '1', // IN lands on the first transient
    tunerOn: lsGet(TUNER_KEY, '0') === '1',
    tunerMute: lsGet(TUNERMUTE_KEY, '1') !== '0',
    temperament: lsGet(TEMPER_KEY, 'et') === 'custom' ? 'custom' : 'et',
    customCents: loadCustomCents(),
    refPitch: (() => { const v = parseFloat(lsGet(REFPITCH_KEY, '440')); return Number.isFinite(v) ? Math.max(400, Math.min(480, v)) : 440; })(),
    tunerMode: (() => { const m = lsGet(TUNERMODE_KEY, 'mono'); return (m === 'chord' || m === 'strings' || m === 'chromatic') ? m : 'mono'; })(),
    tunerChord: loadTunerChord(),           // { root: pitch-class, quality }
    tunerStrings: lsGet(TUNERSTRINGS_KEY, 'guitar') || 'guitar',
    tunerKey: Math.max(-5, Math.min(0, parseInt(lsGet(TUNERKEY_KEY, '0'), 10) || 0)),
    tunerDrop: lsGet(TUNERDROP_KEY, '0') === '1',
    tunerRange: lsGet(TUNERRANGE_KEY, 'steel') || 'steel',   // mono detection window
    cabName: lsGet(CABNAME_KEY, '') || '',
    ampName: lsGet(AMPNAME_KEY, '') || '',
    gridDefault: defaultGrid,       // "cycles" each new track starts with
    deviceId: getStoredDeviceId('looperInput') || '',   // remembered input device
    tracks: [],                     // Track[] — see makeTrack()
    armedTrackId: null,             // the one track that record targets
  };
  // Header master mute (all loops). The live input is independent (audio.js).
  let _muted = false;
  let recording = false;
  // The track the running take belongs to, fixed when ● lands. The armed track
  // can change under a recording (deleting a track re-arms another one), and a
  // take must never be committed over a loop it wasn't recorded for.
  let recTrackId = null;
  // Listeners (looper-strudel.js) told when the set of named takes, or the
  // audio window they're cut from, changes — see the code-tracks section.
  const _codeListeners = new Set();
  function notifyCode() { for (const fn of _codeListeners) { try { fn(); } catch (e) { console.warn('[qualia] looper code listener:', e); } } }
  let _everOpened = false;

  const looperAudio = createLooperAudio({
    audio, syncStrudel,
    // The strip keeps the signal flowing when a pedal's processor crashes;
    // say so where the performer looks, not only in the console.
    onStripFault: (_stage, message) => { setStatus(`⚠ ${message}`); },
  });
  // Freeze pad settings — persisted; applied before any freeze can start.
  try { looperAudio.setFreezeConfig(JSON.parse(lsGet(FREEZE_KEY, 'null')) || {}); } catch {}
  looperAudio.setMaster(model.master);
  looperAudio.setAutoLevel(model.autoLevel);
  looperAudio.setOffsetMs(model.offsetMs);
  if (model.rigLevel > 1) model.rigLimiter = true;   // boosted ⇒ limiter forced on (see setRigLevel)
  looperAudio.primeRig(model.rigLevel, model.rigMuted);             // rig master output level + mute
  looperAudio.primeRigLimiter(model.rigLimiter);                    // rig master brickwall limiter
  looperAudio.primeSignal(model.signalLevel, model.signalMuted);   // value-only; capture opens on a gesture
  looperAudio.setChannels(model.channels);                         // value-only until capture opens
  looperAudio.setInterfaceLevel(model.interfaceDbu);               // NAM input calibration reference
  try { looperAudio.setPedalSense(JSON.parse(lsGet(SENSE_KEY, 'null')) || {}); } catch {}   // value-only until capture opens
  looperAudio.setStripConfig(model.strip);                         // applied when capture opens

  // Per-track renderers + DOM handles, keyed by track id.
  const renderers = new Map();      // id -> renderer
  const rowEls = new Map();         // id -> { row, canvas, gridIn, lengthIn, half, dbl, volSl, panSl, muteBtn, armBtn, ppBtn }
  let _addWrap = null;              // the "+ track" container
  let inputVolSl = null, inputMuteBtn = null, syncStatusEl = null;
  let _orderSeq = 0;                // stable per-track order (persisted, append-only)

  // ── track model ──────────────────────────────────────────────────────────
  function makeTrack() {
    const prev = model.tracks[model.tracks.length - 1];
    return {
      id: nextTrackId(),
      order: _orderSeq++,                           // stable display/persist order
      buffer: null, sampleRate: 0, loopStartBase: 0, regionFrames: 0,
      naturalSeconds: 0, recordedCycles: null,
      anchorCycle: null,                            // Strudel cycle the take's head was played on (phrase lock)
      contentFrames: 0,                             // region minus trailing silence (for "tile")
      grid: model.retroCycles,                      // record-snap + lane width — starts at retro cyc (one block)
      length: null,                                 // cycles the take occupies
      fitMode: prev ? prev.fitMode : 'once',        // once | tile | fit (how the take fills the bar)
      volume: 0.5,                                  // Ditto-centre default
      pan: 0,                                       // −1 left … 0 centre … +1 right
      muted: false,
      preservePitch: false,                         // varispeed by default (only used in "fit")
      code: null,                                   // name given by Strudel's track('name', …), else null
      codeSig: null,                                // the declaration the take was captured for (re-take when it changes)
    };
  }
  function getTrack(id) { return model.tracks.find(t => t.id === id) || null; }
  function armedTrack() { return getTrack(model.armedTrackId); }
  function hasAnyAudio() { return model.tracks.some(t => t.buffer); }

  // ── sync helpers ───────────────────────────────────────────────────────
  function syncOn() { return !!model.syncStrudel; }
  function strudelLive() { return syncOn() && !!syncStrudel?.isStrudelPlaying?.(); }
  function currentCps() {
    if (strudelLive()) {
      const c = syncStrudel?.getStrudelCps?.();
      if (typeof c === 'number' && c > 0) return c;
    }
    return model.cps;
  }
  function setStatus(t) {
    if (status) status.textContent = t;
    // The status line lives in the loop subhead — invisible in mini mode or
    // with the loop section hidden, which used to swallow loader errors and
    // freeze/grab feedback. Mirror those messages to the panel toast so they
    // always land somewhere visible while the panel is open.
    if (t && panel && panel.style.display !== 'none' && (model.mini || !model.loopOpen)) showRigToast(t);
  }

  // The renderer view for one track (its loop region, grid, length, playhead).
  function viewForTrack(track) {
    if (!track || !track.buffer) return null;
    const region = looperAudio.getLoopRegion(track) || { startFrame: 0, endFrame: track.buffer.length };
    return {
      buffer: track.buffer,
      startFrame: region.startFrame,
      endFrame: region.endFrame,
      grid: track.grid,
      length: track.length || track.grid,
      playhead01: looperAudio.isVoicePlaying(track.id) ? looperAudio.getPlayhead01(track.id) : null,
    };
  }

  // ── persistence (IndexedDB) ──────────────────────────────────────────────
  // Recorded loops + per-track settings survive a reload. PCM is stored once on
  // record; setting tweaks re-write the (debounced) record. Buffers are large,
  // so write quietly and degrade gracefully on quota errors.
  const _dirty = new Set();
  let _persistTimer = null;
  // The take revision whose PCM is on disk, per track. While it matches, a
  // change to the track is settings only and is written as a small overlay
  // (looper-store.js) — not a fresh copy + write of the whole take, which is
  // what every fader move, mute and length change used to cost.
  const _persistedRev = new Map();
  function toMeta(t) {
    return {
      id: t.id, order: t.order,
      sampleRate: t.sampleRate, regionFrames: t.regionFrames, contentFrames: t.contentFrames,
      loopStartBase: t.loopStartBase, naturalSeconds: t.naturalSeconds,
      recordedCycles: t.recordedCycles, anchorCycle: t.anchorCycle ?? null,
      grid: t.grid, length: t.length, fitMode: t.fitMode, volume: t.volume, pan: t.pan, muted: t.muted, preservePitch: t.preservePitch,
      code: t.code || null, codeSig: t.codeSig || null,
    };
  }
  function toRecord(t) {
    // Store every channel (stereo when recorded so) — array of Float32Array.
    const pcm = [];
    for (let c = 0; c < t.buffer.numberOfChannels; c++) pcm.push(new Float32Array(t.buffer.getChannelData(c)));
    return { ...toMeta(t), pcm };
  }
  function onPersistErr(e) {
    console.warn('[qualia] looper persist failed:', e);
    if (e && (e.name === 'QuotaExceededError' || /quota/i.test(String(e?.message || '')))) {
      setStatus('storage full — loop kept in memory only');
    }
  }
  function flushPersist() {
    _persistTimer = null;
    for (const id of _dirty) {
      const t = getTrack(id);
      if (!t || !t.buffer) continue;
      const rev = t.rev || 0;
      if (_persistedRev.get(id) === rev) loopStore.putTrackMeta(id, toMeta(t)).catch(onPersistErr);
      else loopStore.putTrack(toRecord(t)).then(() => { _persistedRev.set(id, rev); }, onPersistErr);
    }
    _dirty.clear();
  }
  function persistSoon(id) {
    if (!loopStore.isAvailable()) return;
    _dirty.add(id);
    if (_persistTimer) clearTimeout(_persistTimer);
    _persistTimer = setTimeout(flushPersist, 250);
  }
  // Rebuild persisted loops on load. Does NOT auto-play; arms a fresh empty
  // track so the next record doesn't clobber a restored take.
  async function restoreFromStore({ force = false } = {}) {
    if (!loopStore.isAvailable()) return;
    let recs;
    try { recs = await loopStore.getAllTracks(); }
    catch (e) { console.warn('[qualia] looper restore failed:', e); return; }
    if (!recs || !recs.length) return;
    // If the user already recorded during the (brief) async load, don't clobber
    // — unless we're explicitly reloading after a bundle import.
    if (!force && model.tracks.some(t => t.buffer)) return;
    const restored = [];
    let maxOrder = -1;
    for (const r of recs) {
      const buffer = looperAudio.makeBuffer(r.pcm, r.sampleRate);
      if (!buffer) continue;
      const order = Number.isFinite(r.order) ? r.order : restored.length;
      if (order > maxOrder) maxOrder = order;
      const sr = r.sampleRate || buffer.sampleRate;
      restored.push({
        id: r.id, order,
        buffer, sampleRate: sr,
        loopStartBase: r.loopStartBase || 0,
        regionFrames: r.regionFrames || buffer.length,
        contentFrames: r.contentFrames || r.regionFrames || buffer.length,
        naturalSeconds: r.naturalSeconds || (buffer.length / sr),
        recordedCycles: r.recordedCycles ?? null,
        anchorCycle: Number.isFinite(r.anchorCycle) ? r.anchorCycle : null,
        grid: Math.max(1, Math.min(64, r.grid || model.gridDefault)),
        length: r.length || r.recordedCycles || model.gridDefault,
        // Migrate pre-fitMode loops: a take deliberately stretched (length ≠ its
        // recorded cycles) keeps stretching ("fit"); everything else defaults to
        // the new natural-rate "once".
        fitMode: r.fitMode || ((r.recordedCycles && r.length && r.length !== r.recordedCycles) ? 'fit' : 'once'),
        volume: clamp01(r.volume == null ? 0.5 : r.volume),
        pan: clampPan(r.pan),
        muted: !!r.muted,
        preservePitch: !!r.preservePitch,
        code: typeof r.code === 'string' && r.code ? r.code : null,
        codeSig: typeof r.codeSig === 'string' ? r.codeSig : null,
      });
    }
    if (!restored.length) return;
    _orderSeq = maxOrder + 1;
    _persistedRev.clear();
    for (const t of restored) _persistedRev.set(t.id, t.rev || 0);   // their takes are on disk
    const restoredCount = restored.length;   // before the empty armed track joins the list
    model.tracks = restored;
    const fresh = makeTrack();
    model.tracks.push(fresh);
    model.armedTrackId = fresh.id;
    renderTracks();
    refreshTransport();
    refreshLooperBtn();
    setStatus(`restored ${restoredCount} loop${restoredCount === 1 ? '' : 's'}`);
    notifyCode();
  }

  // ── transport ──────────────────────────────────────────────────────────
  // Free-run record arming. Both hands are busy (computer keys + the steel),
  // so ● can't also be "and… now": the IN point gets to be either a fixed
  // countdown after the press, or the first note actually played. Neither
  // applies while synced to Strudel — the cycle grid owns the IN point there.
  const COUNT_IN_PULSES = 2;
  let _armTimer = null;             // pending delayed-record timeout id
  function isArming() { return _armTimer != null; }
  function freeRunArming() {
    if (syncOn()) return { delay: 0, transient: false };
    return { delay: Math.max(0, model.recDelaySec || 0), transient: !!model.recTransient };
  }
  // A second ● (or a pause / audio stop) during the countdown aborts it.
  function cancelArming(msg) {
    if (_armTimer == null) return false;
    clearTimeout(_armTimer); _armTimer = null;
    if (msg) setStatus(msg);
    refreshTransport();
    refreshLooperBtn();
    return true;
  }

  async function startRecording() {
    if (recording || _capture) return;
    if (cancelArming('record cancelled')) return;
    const { delay, transient } = freeRunArming();
    if (delay > 0) {
      // Pips lead the IN point: evenly spaced over the delay, the last one a
      // beat before ● lands (so the final gap IS the "and…").
      if (model.recCountIn) looperAudio.playCountIn({ pulses: COUNT_IN_PULSES, spacingSec: delay / COUNT_IN_PULSES });
      _armTimer = setTimeout(() => {
        _armTimer = null;
        armRecording(transient);
      }, delay * 1000);
      setStatus(`recording in ${delay % 1 ? delay.toFixed(1) : delay}s…`);
      refreshTransport();
      refreshLooperBtn();
      return;
    }
    return armRecording(transient);
  }

  async function armRecording(transient = false) {
    if (recording) return;
    let t = armedTrack();
    if (!t) return;
    // Default (recordNewTrack): record is ADDITIVE, like grab — an armed track
    // that already holds a take is kept, and the recording lands in a fresh
    // track that becomes the armed one. A still-blank armed track is reused so
    // record never strands an empty lane. Turn the "rec → new track" prop off
    // to get the old replace-the-armed-take behavior.
    if (model.recordNewTrack && t.buffer) {
      const fresh = makeTrack();
      fresh.grid = t.grid;
      model.tracks.push(fresh);
      model.armedTrackId = fresh.id;
      renderTracks();
      t = fresh;
    }
    looperAudio.stopVoice(t.id);   // record replaces the (possibly fresh) armed take
    recTrackId = t.id;
    setStatus('arming…');
    try {
      const res = await looperAudio.startRecording({
        grid: t.grid, syncOn: syncOn(), cps: currentCps(), deviceId: model.deviceId,
        transientStart: transient,
        // Fires on the main thread the moment the first note crosses the bar.
        onTransient: () => { setStatus('recording — loop starts here'); refreshTransport(); },
      });
      recording = true;
      refreshTransport();
      refreshLooperBtn();
      renderers.get(t.id)?.start();
      try { picker?.populate?.(model.deviceId); } catch {}
      setStatus(res?.snapped ? 'recording — locks to cycle'
        : res?.listening ? 'listening — loop starts on your first note'
        : (syncOn() ? 'recording (strudel idle — free)' : 'recording…'));
    } catch (err) {
      console.warn('[qualia] looper record failed:', err);
      setStatus('mic error — check permissions');
      recording = false;
      refreshTransport();
    }
  }

  async function stopRecording() {
    if (cancelArming('record cancelled')) return;   // still counting in — abort instead
    // A code capture has its OUT fixed already, so a manual ■ (or pause / rig
    // stop) can only mean "never mind": drop it.
    if (_capture) { endCodeCapture(_capture, false, 'cancelled'); return; }
    if (!recording) return;
    const t = getTrack(recTrackId);
    recTrackId = null;
    setStatus('finishing…');
    const res = await looperAudio.stopRecording({ grid: t ? t.grid : model.gridDefault, syncOn: syncOn() });
    recording = false;
    refreshLooperBtn();
    if (!res || !t) {
      refreshTransport();
      if (t) renderers.get(t.id)?.stop();
      setStatus('nothing captured');
      return;
    }
    await commitTake(t, res, 'recorded');
  }

  // Apply a finished take (from record OR retro grab) to a track: store the
  // buffer + region metadata, refresh the row, persist, and play it (other
  // tracks keep looping). `verb` is the status prefix ("recorded" / "grabbed").
  async function commitTake(t, res, verb, playOpts) {
    const cyc = (res.recordedCycles != null && res.recordedCycles > 0) ? res.recordedCycles : Math.max(t.grid, 1);
    t.buffer = res.buffer;
    t.sampleRate = res.sampleRate;
    t.loopStartBase = res.loopStartBase;
    t.regionFrames = res.regionFrames;
    t.contentFrames = res.contentFrames || res.regionFrames;
    t.naturalSeconds = res.naturalSeconds;
    t.recordedCycles = cyc;
    t.anchorCycle = Number.isFinite(res.anchorCycle) ? res.anchorCycle : null;
    t.length = cyc;
    t.rev = (t.rev || 0) + 1;      // a new take in the same track (see takeKey)
    notifyCode();
    renderers.get(t.id)?.invalidate();
    refreshTrackRow(t);
    refreshAddBtn();
    refreshTransport();
    persistSoon(t.id);            // save the new take (PCM + settings) to IndexedDB
    setStatus(`${verb} · ${fmtLen(cyc)} cyc`);
    await playVoice(t, playOpts);  // play the new take; other tracks keep looping
    syncRenderers();
  }

  // ⟲ retro — grab the last N cycles from the always-on live buffer into the
  // armed track, phase-locked to the grid. The buffer must be running (capture
  // open) and the AudioWorklet available (the ring lives in the processor).
  let _grabbing = false;
  async function doRetroGrab() {
    if (recording || _grabbing || _capture) return;   // a grab may wait for its downbeat — don't stack them
    if (!looperAudio.isRetroCapable()) { setStatus('retro needs AudioWorklet'); return; }
    if (!looperAudio.isCapturing()) { setStatus('turn the buffer on first'); return; }
    // Grab off the armed take's grid (or the default if nothing's armed yet).
    const armed = armedTrack();
    const grid = model.retroCycles;   // grab works in retro-cyc blocks; the new track snaps to one block
    // Synced but Strudel stopped: there's no grid to cut on, so the grab is
    // free-length at the panel cps — say so rather than silently guessing.
    setStatus(syncOn() && !strudelLive() ? `grabbing (strudel stopped — free @ ${model.cps} cps)…` : 'grabbing…');
    let res = null;
    _grabbing = true;
    try {
      res = await looperAudio.grabRetro({ grid, syncOn: syncOn(), cps: currentCps(), cycles: model.retroCycles, auto: true });
    } catch (e) { console.warn('[qualia] retro grab failed:', e); }
    finally { _grabbing = false; }
    if (!res) { setStatus('buffer too short — play a few more bars'); refreshTransport(); return; }
    // Grab is additive: land it in a FRESH track so it layers instead of
    // overwriting. Reuse the armed track only when it's still blank, so we don't
    // strand an empty lane (and only after a successful grab, so a failed grab
    // never spawns a stray track).
    let t;
    if (armed && !armed.buffer) {
      t = armed;
      t.grid = grid;
      looperAudio.stopVoice(t.id);
    } else {
      t = makeTrack(); t.grid = grid;
      model.tracks.push(t);
      model.armedTrackId = t.id;
      renderTracks();
    }
    // Grabbing means "I want to hear this back": if the looper was stopped,
    // start the whole looper, not just the new take. Sampled after the grab
    // lands (it can wait for a downbeat) so a play/stop meanwhile wins.
    const wasPlaying = looperAudio.anyPlaying();
    await commitTake(t, res, 'grabbed');
    if (!wasPlaying) {
      const others = model.tracks.filter(o => o !== t && o.buffer && !o.tapeOnly && !looperAudio.isVoicePlaying(o.id));
      for (const o of others) await looperAudio.playVoice(o, { grid: o.grid, syncOn: syncOn(), cps: currentCps(), immediate: model.immediate });
      if (others.length) { syncRenderers(); refreshTransport(); refreshLooperBtn(); setStatus(`grabbed · ${fmtLen(t.length)} cyc · looping`); }
    }
  }

  // ── code tracks — the Strudel `track(name, cycles)` surface ───────────────
  // A track made from code carries a `code` name. looper-strudel.js declares
  // them per editor eval and drives the primitives below (exposed as
  // `looper.code`). A capture is an ordinary synced take with its length fixed
  // up front: IN on the next `snap` downbeat (after at least `lead` cycles of
  // count-in, so there's time to get hands on the instrument), OUT exactly
  // `cycles` later, stopped automatically, then looped at once. One capture at
  // a time — the recorder is a single stream; callers queue.
  const codeTrack = (name) => model.tracks.find(t => t.code === name) || null;
  // `ref` → track: a code name, or a 1-based row number in the rig panel.
  function trackByRef(ref) {
    if (typeof ref === 'number') return Number.isFinite(ref) ? (model.tracks[Math.round(ref) - 1] || null) : null;
    if (typeof ref !== 'string' || !ref) return null;
    return codeTrack(ref) || (/^\d+$/.test(ref) ? (model.tracks[+ref - 1] || null) : null);
  }
  function strudelClock() {
    const info = syncStrudel?.getStrudelCyclePos?.();
    return (info && info.cps > 0 && Number.isFinite(info.pos)) ? info : null;
  }
  // { name, trackId, cycles, snap, lead, sig, prevArmed, created, phase, timer,
  //   cycleIn, lastPos, lost, stoppedOld, resolve } — phase: 'clock' (waiting
  // for a readable Strudel clock) → 'armed' (counting in to the IN downbeat)
  // → 'recording' → 'finishing' (waiting out OUT + the post-roll pad).
  let _capture = null;
  function codeBusy() { return !!_capture || recording || isArming() || _grabbing; }

  function trackInfo(t) {
    if (!t) return null;
    const cap = (_capture && _capture.trackId === t.id) ? _capture : null;
    return {
      index: model.tracks.indexOf(t) + 1,
      name: t.code || null,
      hasTake: !!t.buffer,
      playing: looperAudio.isVoicePlaying(t.id),
      phase: looperAudio.isVoicePlaying(t.id) ? looperAudio.getPlayhead01(t.id) : null,   // 0..1 through the loop
      cycles: t.buffer ? (t.length || t.grid) : null,
      anchorCycle: Number.isFinite(t.anchorCycle) ? t.anchorCycle : null,
      muted: !!t.muted || !!t.codeMute,
      takeKey: t.buffer ? takeKey(t) : null,
      rig: !t.tapeOnly,
      sig: t.codeSig || null,
      capturing: cap ? cap.phase : null,
      capturingSig: cap ? cap.sig : null,
    };
  }

  // Start a fixed-length capture into the code track `name` (created on
  // demand). Resolves when it ends — { ok: true } once the take is looping,
  // else { ok: false, reason }.
  function codeCapture(name, { cycles, snap, lead = 1, sig = null, handover = false } = {}) {
    return new Promise((resolve) => {
      const N = Math.max(1, Math.min(64, Math.round(cycles) || 0));
      if (typeof name !== 'string' || !name || !(cycles > 0)) { resolve({ ok: false, reason: 'bad arguments' }); return; }
      if (codeBusy()) { resolve({ ok: false, reason: 'busy' }); return; }
      const S = Math.max(1, Math.min(64, Math.round(snap) || N));
      let t = codeTrack(name);
      const created = !t;
      if (!t) {
        t = makeTrack(); t.code = name; t.fitMode = 'once';
        // Above any trailing blank lanes, so the spare armed lane stays last.
        let at = model.tracks.length;
        while (at > 0 && !model.tracks[at - 1].buffer && !model.tracks[at - 1].code) at--;
        model.tracks.splice(at, 0, t);
      }
      t.grid = S;
      const cap = _capture = {
        name, trackId: t.id, cycles: N, snap: S, lead: Math.max(0, +lead || 0), sig,
        prevArmed: model.armedTrackId, created, handover: !!handover, handoverAt: null,
        phase: 'clock', timer: null, cycleIn: null, lastPos: null, lost: 0, stoppedOld: false, resolve,
      };
      model.armedTrackId = t.id;
      renderTracks();
      refreshTransport();
      refreshLooperBtn();
      setStatus(`track ${name}: waiting for strudel…`);
      runCodeCapture(cap, t);
    });
  }
  async function runCodeCapture(cap, t) {
    // The eval that declared this track may have only just started Strudel:
    // wait for a readable, fresh cycle clock before deciding the IN downbeat.
    const t0 = performance.now();
    while (_capture === cap && !(strudelClock() && (syncStrudel?.isStrudelSchedulerFresh?.() ?? true))) {
      if (performance.now() - t0 > 4000) { endCodeCapture(cap, false, 'strudel is not playing'); return; }
      await new Promise((r) => setTimeout(r, 60));
    }
    if (_capture !== cap) return;
    let res = null;
    try {
      res = await looperAudio.startRecording({
        grid: cap.snap, syncOn: true, cps: currentCps(), deviceId: model.deviceId,
        lengthCycles: cap.cycles, minLeadCycles: cap.lead,
      });
    } catch (err) {
      console.warn('[qualia] looper code capture failed:', err);
      if (_capture === cap) endCodeCapture(cap, false, 'mic error — check permissions');
      return;
    }
    // Cancelled while the input was opening: drop what just started (unless a
    // manual take has claimed the recorder in the meantime).
    if (_capture !== cap) { if (!recording) looperAudio.abortRecording(); return; }
    if (!res?.snapped) { looperAudio.abortRecording(); endCodeCapture(cap, false, 'no strudel clock'); return; }
    recording = true;
    cap.phase = 'armed';
    cap.cycleIn = res.cycleIn;
    refreshTransport();
    refreshLooperBtn();
    renderers.get(t.id)?.start();
    try { picker?.populate?.(model.deviceId); } catch {}
    setStatus(`track ${cap.name}: ${fmtLen(cap.cycles)} cyc from cycle ${res.cycleIn}`);
    cap.timer = setInterval(() => codeCaptureTick(cap), 40);
  }
  function codeCaptureTick(cap) {
    if (_capture !== cap || cap.phase === 'finishing') return;
    if (!getTrack(cap.trackId) || !looperAudio.isRecording()) { endCodeCapture(cap, false, 'cancelled'); return; }
    const info = strudelClock();
    if (!info || !syncStrudel?.isStrudelPlaying?.()) {
      // Strudel stopped under the take — there's no phrase left to capture.
      // (A few ticks of grace: a re-eval can blink the clock.)
      if (++cap.lost >= 6) endCodeCapture(cap, false, 'strudel stopped');
      return;
    }
    cap.lost = 0;
    // The cycle counter jumped backwards (Strudel restarted, or a sync jump):
    // the planned IN/OUT cycles no longer mean what they did.
    if (cap.lastPos != null && info.pos < cap.lastPos - 0.5) { endCodeCapture(cap, false, 'strudel restarted'); return; }
    cap.lastPos = info.pos;
    if (cap.phase === 'armed' && info.pos >= cap.cycleIn) {
      cap.phase = 'recording';
      // A re-take replaces the old one on the downbeat: it keeps looping
      // through the count-in and stops as the new take starts.
      const t = getTrack(cap.trackId);
      if (t && looperAudio.isVoicePlaying(t.id)) { looperAudio.stopVoice(t.id); cap.stoppedOld = true; }
      refreshTransport();
    }
    if ((cap.cycleIn + cap.cycles - info.pos) / info.cps <= 0.12) finishCodeCapture(cap);
  }
  async function finishCodeCapture(cap) {
    cap.phase = 'finishing';
    if (cap.timer) { clearInterval(cap.timer); cap.timer = null; }
    const res = await looperAudio.stopRecording({ grid: cap.snap, syncOn: true });
    if (_capture !== cap) return;              // cancelled while waiting out OUT + pad
    recording = false;
    refreshLooperBtn();
    const t = getTrack(cap.trackId);
    if (!res || !t) { endCodeCapture(cap, false, 'nothing captured'); return; }
    t.codeSig = cap.sig;
    t.fitMode = 'once';
    await commitTake(t, res, `track ${cap.name}`, { immediate: true });
    // Declared by tape() only: Strudel plays this take as a sample, starting
    // on the next loop boundary. The rig voice covers the pass in between
    // (so the take is heard right after it's recorded) and hands over there.
    if (cap.handover) cap.handoverAt = codeHandover(cap.name);
    endCodeCapture(cap, true);
  }
  function endCodeCapture(cap, ok, reason) {
    if (_capture !== cap) return;
    _capture = null;
    if (cap.timer) { clearInterval(cap.timer); cap.timer = null; }
    let rebuilt = false;
    const t = getTrack(cap.trackId);
    if (!ok) {
      if (cap.phase !== 'clock') { looperAudio.abortRecording(); recording = false; }
      if (t) {
        renderers.get(t.id)?.stop();
        if (!t.buffer && cap.created) {
          // Made for this capture and never got a take: no blank named lane.
          looperAudio.removeTrack(t.id);
          model.tracks = model.tracks.filter(x => x !== t);
          rebuilt = true;
        } else if (t.buffer && cap.stoppedOld && reason !== 'released') {
          playVoice(t, { immediate: true });   // failed re-take: the old one comes back
        }
      }
    }
    // Hand the arm back so a manual ● can't land on the code take.
    const prev = getTrack(cap.prevArmed);
    if (prev && prev.id !== cap.trackId) model.armedTrackId = prev.id;
    else {
      let spare = null;
      for (let i = model.tracks.length - 1; i >= 0 && !spare; i--) {
        const x = model.tracks[i];
        if (!x.buffer && !x.code) spare = x;
      }
      if (!spare) { spare = makeTrack(); model.tracks.push(spare); rebuilt = true; }
      model.armedTrackId = spare.id;
    }
    if (rebuilt) renderTracks(); else { refreshArmIndicators(); syncRenderers(); }
    refreshTransport();
    refreshLooperBtn();
    if (!ok && reason) setStatus(`track ${cap.name}: ${reason}`);
    if (rebuilt) notifyCode();
    cap.resolve({ ok, reason: ok ? null : reason, handoverAt: cap.handoverAt });
  }
  // Play a take that isn't playing (dropped in at its locked phase).
  function codePlay(ref) {
    const t = trackByRef(ref);
    if (!t || !t.buffer) return false;
    _switches.delete(t.id);
    if (!looperAudio.isVoicePlaying(t.id)) playVoice(t, { immediate: true }).then(() => { syncRenderers(); setStatus(strudelLive() ? 'looping · locked' : 'looping'); });
    return true;
  }
  // Stop a track's voice (the take is kept) and drop a capture aimed at it.
  function codeRelease(ref) {
    if (_capture && _capture.name === ref) endCodeCapture(_capture, false, 'released');
    const t = trackByRef(ref);
    if (!t) return false;
    _switches.delete(t.id);
    looperAudio.stopVoice(t.id);
    syncRenderers();
    refreshTransport();
    refreshLooperBtn();
    return true;
  }

  // ── rig voice ⇄ Strudel sample hand-over ──
  // A take can also be played by Strudel itself (looper-strudel.js registers
  // named takes as sounds; `tape('a')` plays one, starting a pass on every
  // loop boundary). Switching a take between the rig voice and that sample
  // happens ON a boundary, so nothing is cut mid-pass and nothing doubles:
  //   handover       — the rig voice keeps playing and stops (short fade) on
  //                    the next boundary, where the sample's next pass starts
  //   playAtBoundary — the rig voice starts on the next boundary, where the
  //                    sample pass that's still ringing ends
  const HANDOVER_LEAD = 0.25;      // cycles: clear of the window Strudel has already scheduled
  const _switches = new Map();     // trackId → { type: 'stop' | 'play', cycle }
  let _switchTimer = null;
  const takeCycles = (t) => t.length || t.recordedCycles || t.grid || 1;
  function scheduleSwitch(t, type) {
    const info = strudelClock();
    if (!info) return null;
    const cycle = nextLoopBoundary(info.pos, t.anchorCycle, takeCycles(t), HANDOVER_LEAD);
    _switches.set(t.id, { type, cycle });
    if (!_switchTimer) _switchTimer = setInterval(tickSwitches, 30);
    return cycle;
  }
  function tickSwitches() {
    const info = strudelClock();
    for (const [id, sw] of _switches) {
      const t = getTrack(id);
      if (!t || !t.buffer) { _switches.delete(id); continue; }
      if (!info) continue;                       // Strudel stopped: hold (a bridging loop keeps looping)
      const N = takeCycles(t);
      // The cycle counter restarted under us: aim at the next boundary again.
      if (info.pos < sw.cycle - N - 1) sw.cycle = nextLoopBoundary(info.pos, t.anchorCycle, N, HANDOVER_LEAD);
      const remaining = (sw.cycle - info.pos) / info.cps;
      if (sw.type === 'stop' && remaining <= 0.12) {
        _switches.delete(id);
        const wait = Math.max(0, remaining);
        looperAudio.stopVoiceIn(id, wait);
        setTimeout(() => { syncRenderers(); refreshTransport(); refreshLooperBtn(); }, (wait + 0.1) * 1000);
      } else if (sw.type === 'play' && remaining <= 0.085) {
        _switches.delete(id);                    // playVoice's own lookahead lands it on the boundary
        if (!t.tapeOnly) playVoice(t, { immediate: true }).then(syncRenderers);
      }
    }
    if (!_switches.size && _switchTimer) { clearInterval(_switchTimer); _switchTimer = null; }
  }
  // → the boundary cycle the rig voice will stop on, or null when it isn't
  // (or can't be) bridging — then the voice, if any, has been stopped now.
  function codeHandover(ref) {
    const t = trackByRef(ref);
    if (!t || !t.buffer) return null;
    if (!looperAudio.isVoicePlaying(t.id)) { _switches.delete(t.id); return null; }
    const cycle = syncOn() ? scheduleSwitch(t, 'stop') : null;
    if (cycle == null) codeRelease(ref);         // free-running / no clock: no boundary to wait for
    return cycle;
  }
  function codePlayAtBoundary(ref) {
    const t = trackByRef(ref);
    if (!t || !t.buffer) return null;
    if (looperAudio.isVoicePlaying(t.id)) { _switches.delete(t.id); return null; }
    const cycle = syncOn() ? scheduleSwitch(t, 'play') : null;
    if (cycle == null) codePlay(ref);
    return cycle;
  }
  // Which engine plays this take + the code-side mix (track(…, { gain, mute })).
  function codeSetMode(ref, { rig = true, gain = 1, mute = false } = {}) {
    const t = trackByRef(ref);
    if (!t) return false;
    t.tapeOnly = !rig;
    t.codeGain = Number.isFinite(+gain) ? Math.max(0, Math.min(2, +gain)) : 1;
    t.codeMute = !!mute;
    looperAudio.setTrackMod(t.id, { gain: t.codeGain, mute: t.codeMute });
    return true;
  }
  // The loop region as PCM (views, not copies) for registering the take as a
  // Strudel sound, with what's needed to play it in phase: its length in
  // cycles and the Strudel cycle its head was recorded on.
  const takeKey = (t) => `${t.id}:${t.rev || 0}:${looperAudio.getOffsetFrames(t)}:${t.regionFrames}`;
  function codeExportTake(ref) {
    const t = trackByRef(ref);
    if (!t || !t.buffer) return null;
    const start = looperAudio.getOffsetFrames(t);
    const channels = [];
    for (let c = 0; c < t.buffer.numberOfChannels; c++) channels.push(t.buffer.getChannelData(c).subarray(start, start + t.regionFrames));
    return { key: takeKey(t), channels, sampleRate: t.sampleRate || t.buffer.sampleRate };
  }

  // Give a track a code name (or take it away with null / ''), so a take
  // grabbed or recorded in the panel can be played as tape('riff') /
  // s("loop_riff") and declared by track('riff'). The take counts as
  // captured for its current length, so track('riff', <that length>) plays
  // it instead of re-recording. Names are validated by the caller
  // (looper-strudel.js). → true when the track now carries that name.
  function codeRename(ref, name) {
    const t = trackByRef(ref);
    if (!t) return false;
    if (_capture && _capture.trackId === t.id) return false;   // mid-capture: the name is the capture's
    if (name) {
      const other = codeTrack(name);
      if (other && other !== t) return false;
      if (t.code !== name) t.codeSig = t.buffer ? `${t.length || t.grid}:0` : null;
      t.code = name;
    } else {
      t.code = null;
      t.codeSig = null;
    }
    if (t.buffer) persistSoon(t.id);
    renderTracks();
    notifyCode();
    return true;
  }

  function codeClear(ref) {
    const t = trackByRef(ref);
    if (!t) return false;
    if (_capture && _capture.trackId === t.id) endCodeCapture(_capture, false, 'released');
    deleteTrack(t.id);
    return true;
  }
  // Renderer views for the ._wave() widget: the take in ONE lane (the panel
  // wraps it into `snap`-wide lanes; inline there's one strip per track).
  const NOT_RECORDING = { recording: false };
  function codeView(ref) {
    const v = viewForTrack(trackByRef(ref));
    if (v) v.grid = v.length;
    return v;
  }
  function codeRecordView(ref) {
    const t = trackByRef(ref);
    if (!t || !recording || model.armedTrackId !== t.id) return NOT_RECORDING;
    const lv = looperAudio.getLiveView();
    if (lv.recording && lv.lengthCycles > 0) lv.grid = lv.lengthCycles;
    return lv;
  }
  // What a track is doing right now, for the widget's label:
  // none | empty | wait | count | rec | finishing | playing | stopped.
  function codeState(ref) {
    const t = trackByRef(ref);
    if (!t) return { state: 'none' };
    const out = trackInfo(t);
    const cap = (_capture && _capture.trackId === t.id) ? _capture : null;
    if (cap && cap.phase === 'clock') out.state = 'wait';
    else if (recording && model.armedTrackId === t.id) {
      const lv = looperAudio.getLiveView();
      out.toInCycles = lv.toInCycles || 0;
      out.head = lv.headCycle || 0;
      out.target = lv.lengthCycles || 0;
      out.state = (cap && cap.phase === 'finishing') ? 'finishing' : (out.toInCycles > 0 ? 'count' : 'rec');
    } else out.state = !t.buffer ? 'empty' : (out.playing ? 'playing' : 'stopped');
    return out;
  }
  function getScopeAnalyser(source) {
    if (source === 'in') return looperAudio.getCaptureAnalyser?.() || null;
    if (source === 'loops') return looperAudio.getLoopAnalyser?.() || null;
    return looperAudio.getOutputAnalyser?.() || null;
  }

  // ── live lookback buffer ───────────────────────────────────────────────────
  async function setBuffer(on) {
    model.bufferOn = !!on;
    lsSet(BUFFER_KEY, model.bufferOn ? '1' : '0');
    if (model.bufferOn) {
      try {
        const capable = await looperAudio.startBuffer(model.deviceId);
        setStatus(capable ? 'live buffer on' : 'retro unavailable (no AudioWorklet)');
        try { picker?.populate?.(model.deviceId); } catch {}
      } catch (e) {
        console.warn('[qualia] buffer start failed:', e);
        model.bufferOn = false; lsSet(BUFFER_KEY, '0');
        setStatus('mic error — check permissions');
      }
    } else {
      looperAudio.stopBuffer();
      setStatus('live buffer off');
    }
    refreshBufferBtn();
    refreshTransport();
  }
  function setRetroCycles(v) {
    const n = Math.max(1, Math.min(64, parseInt(v, 10) || 1));
    model.retroCycles = n;
    lsSet(RETRO_KEY, n);
    // Still-blank tracks follow it (they snap to one retro block); recorded
    // tracks keep the snap they were made with.
    for (const t of model.tracks) if (!t.buffer && t.grid !== n) { t.grid = n; renderers.get(t.id)?.invalidate(); refreshTrackRow(t); }
  }

  // Play (or re-lock) one track's voice. `immediate` overrides the panel's
  // "start now" setting for this start (code tracks drop in mid-loop at the
  // locked phase, the way a Strudel pattern resumes mid-cycle).
  async function playVoice(track, { immediate = model.immediate } = {}) {
    if (!track || !track.buffer) return;
    await looperAudio.playVoice(track, { grid: track.grid, syncOn: syncOn(), cps: currentCps(), immediate });
    renderers.get(track.id)?.start();
    refreshTransport();
    refreshLooperBtn();
  }

  // ▶ — play every recorded track, locked to the same boundary.
  async function playAll() {
    // Not the takes Strudel is playing itself (tape('a') without track('a')) —
    // the rig voice on top would double them.
    const withAudio = model.tracks.filter(t => t.buffer && !t.tapeOnly);
    if (!withAudio.length) return;
    for (const t of withAudio) {
      await looperAudio.playVoice(t, { grid: t.grid, syncOn: syncOn(), cps: currentCps(), immediate: model.immediate });
    }
    syncRenderers();
    refreshTransport();
    refreshLooperBtn();
    setStatus(strudelLive() ? 'looping · locked' : 'looping');
  }

  // ■ — stop all loops (they re-lock from the boundary on next play).
  function stop() {
    looperAudio.stopAll();
    syncRenderers();
    refreshTransport();
    refreshLooperBtn();
    if (hasAnyAudio()) setStatus('stopped');
  }

  // ⟲ — realign all playing loops to the next boundary.
  function realign() { if (looperAudio.anyPlaying()) playAll(); }

  // ── per-track operations ─────────────────────────────────────────────────
  function setTrackLength(id, v) {
    const t = getTrack(id);
    if (!t || !t.buffer) return;
    const next = Math.max(0.5, Math.min(64, v));
    if (next === t.length) return;
    t.length = next;
    renderers.get(id)?.invalidate();
    refreshTrackRow(t);
    if (looperAudio.isVoicePlaying(id)) playVoice(t);
    persistSoon(id);
    notifyCode();
  }
  function setTrackVolume(id, v) {
    const t = getTrack(id);
    if (!t) return;
    t.volume = clamp01(v);
    looperAudio.setTrackVolume(id, t.volume);
    persistSoon(id);
  }
  function setTrackPan(id, v) {
    const t = getTrack(id);
    if (!t) return;
    t.pan = clampPan(v);
    looperAudio.setTrackPan(id, t.pan);
    const sl = rowEls.get(id)?.panSl;
    if (sl) sl.title = panTitle(t.pan);
    persistSoon(id);
  }
  function setTrackMuted(id, on) {
    const t = getTrack(id);
    if (!t) return;
    t.muted = !!on;
    looperAudio.setTrackMuted(id, t.muted);
    refreshTrackRow(t);
    persistSoon(id);
  }
  function setTrackGrid(id, v) {
    const t = getTrack(id);
    if (!t) return;
    const g = Math.max(1, Math.min(64, parseInt(v, 10) || 1));
    if (g === t.grid) return;
    t.grid = g;
    model.gridDefault = g; lsSet(GRID_KEY, g);   // next new track inherits it
    renderers.get(id)?.invalidate();
    if (looperAudio.isVoicePlaying(id)) playVoice(t);
    persistSoon(id);
  }
  // Toggle pitch-preserving time-stretch for a track. Re-locks the voice so the
  // varispeed ⇄ stretch swap takes effect seamlessly (others keep playing).
  function setTrackPreserve(id, on) {
    const t = getTrack(id);
    if (!t) return;
    t.preservePitch = !!on;
    refreshTrackRow(t);
    if (looperAudio.isVoicePlaying(id)) playVoice(t);
    persistSoon(id);
  }
  const FIT_MODES = ['once', 'tile', 'fit'];
  function setTrackFitMode(id, mode) {
    const t = getTrack(id);
    if (!t || !FIT_MODES.includes(mode)) return;
    t.fitMode = mode;
    renderers.get(id)?.invalidate();
    refreshTrackRow(t);
    if (looperAudio.isVoicePlaying(id)) playVoice(t);
    persistSoon(id);
  }
  function cycleTrackFitMode(id) {
    const t = getTrack(id);
    if (!t) return;
    const i = FIT_MODES.indexOf(t.fitMode || 'once');
    setTrackFitMode(id, FIT_MODES[(i + 1) % FIT_MODES.length]);
  }
  /** Drop the take being recorded (nothing is committed). */
  function discardTake(why) {
    if (!recording || _capture) return;   // a code capture cancels itself (codeCaptureTick)
    try { looperAudio.abortRecording(); } catch {}
    const id = recTrackId;
    recording = false;
    recTrackId = null;
    if (id) renderers.get(id)?.stop();
    setStatus(why);
  }
  function deleteTrack(id) {
    // Deleting the track that is being recorded into abandons the take. It used
    // to keep recording, and ■ then committed it over whichever track had been
    // re-armed — silently replacing a loop that was already playing.
    const wasRecordingHere = recording && id === recTrackId;
    if (wasRecordingHere) discardTake('take discarded');
    looperAudio.removeTrack(id);
    renderers.get(id)?.dispose();
    renderers.delete(id);
    _dirty.delete(id);
    _persistedRev.delete(id);
    if (loopStore.isAvailable()) loopStore.deleteTrack(id).catch(() => {});
    model.tracks = model.tracks.filter(t => t.id !== id);
    if (model.armedTrackId === id) model.armedTrackId = null;
    if (!model.tracks.length) {
      const t = makeTrack(); model.tracks.push(t); model.armedTrackId = t.id;
    } else if (!getTrack(model.armedTrackId)) {
      model.armedTrackId = model.tracks[model.tracks.length - 1].id;
    }
    renderTracks();
    refreshTransport();
    refreshLooperBtn();
    setStatus(wasRecordingHere ? 'take discarded — track deleted' : 'deleted');
    notifyCode();
  }
  function clearAll() {
    discardTake('take discarded');
    looperAudio.removeAll();
    for (const r of renderers.values()) r.dispose();
    renderers.clear();
    _dirty.clear();
    _persistedRev.clear();
    if (loopStore.isAvailable()) loopStore.clearAll().catch(() => {});
    model.tracks = [];
    const t = makeTrack(); model.tracks.push(t); model.armedTrackId = t.id;
    renderTracks();
    refreshTransport();
    refreshLooperBtn();
    setStatus('cleared');
    notifyCode();
  }
  function addTrack() {
    const t = makeTrack();
    model.tracks.push(t);
    model.armedTrackId = t.id;
    renderTracks();
    refreshTransport();
    setStatus('track added — armed');
  }
  function armTrack(id) {
    if (!getTrack(id) || recording) return;
    model.armedTrackId = id;
    refreshArmIndicators();
  }
  // Trim one lane (grid cycles) off the front or back of a take — for dropping
  // a late start or a trailing bar. Removes the matching slice of buffer frames
  // and the same number of cycles from `length`, so tempo/pitch are unchanged
  // (rate = naturalSeconds/(length/cps) stays constant). Needs length > grid so
  // at least one lane remains.
  function trimTrack(id, which) {
    const t = getTrack(id);
    if (!t || !t.buffer || !t.length || t.length <= t.grid) return;
    const oldRegion = t.regionFrames;
    const fpl = Math.round(oldRegion * (t.grid / t.length));   // frames in one lane
    if (fpl <= 0 || fpl >= oldRegion) return;
    if (which === 'first') t.loopStartBase += fpl;
    t.regionFrames = oldRegion - fpl;
    t.length = t.length - t.grid;
    t.naturalSeconds = t.regionFrames / (t.sampleRate || 48000);
    if (t.recordedCycles) t.recordedCycles = t.recordedCycles * (t.regionFrames / oldRegion);
    applyCanvasHeight(t);
    renderers.get(id)?.invalidate();
    refreshTrackRow(t);
    if (looperAudio.isVoicePlaying(id)) playVoice(t);
    persistSoon(id);
    setStatus(which === 'first' ? 'trimmed first lane' : 'trimmed last lane');
  }

  // ── per-track waveform height ──────────────────────────────────────────────
  // Lanes are compact and the canvas grows with lane count (capped) so a take
  // takes only the space it needs and more tracks fit on screen.
  const LANE_PX = 24, CANVAS_MIN = 40, CANVAS_MAX = 140;
  function laneCount(t) {
    if (!t.buffer || !t.length) return 1;
    return Math.max(1, Math.ceil(t.length / t.grid - 1e-6));
  }
  function applyCanvasHeight(t) {
    const el = rowEls.get(t.id);
    if (!el?.canvas) return;
    const h = Math.max(CANVAS_MIN, Math.min(CANVAS_MAX, laneCount(t) * LANE_PX));
    el.canvas.style.height = h + 'px';
    renderers.get(t.id)?.resize();
  }

  // ── right-click context menu (trim / delete) on a track's waveform ─────────
  let _ctxMenu = null;
  function hideCtxMenu() {
    if (!_ctxMenu) return;
    _ctxMenu.remove(); _ctxMenu = null;
    document.removeEventListener('pointerdown', onCtxAway, true);
    document.removeEventListener('keydown', onCtxKey, true);
    window.removeEventListener('blur', hideCtxMenu);
  }
  function onCtxAway(e) { if (_ctxMenu && !_ctxMenu.contains(e.target)) hideCtxMenu(); }
  function onCtxKey(e) { if (e.key === 'Escape') hideCtxMenu(); }
  function showTrackMenu(track, x, y) {
    hideCtxMenu();
    const menu = document.createElement('div');
    menu.className = 'looper-ctx-menu';
    const canTrim = !!track.buffer && track.length > track.grid;
    const item = (label, fn, disabled) => {
      const b = document.createElement('button');
      b.type = 'button'; b.textContent = label; b.disabled = !!disabled;
      b.addEventListener('click', () => { hideCtxMenu(); fn(); });
      return b;
    };
    const hr = document.createElement('hr');
    menu.append(
      item(`Trim first lane (−${track.grid} cyc)`, () => trimTrack(track.id, 'first'), !canTrim),
      item(`Trim last lane (−${track.grid} cyc)`, () => trimTrack(track.id, 'last'), !canTrim),
      hr,
      item('Delete track', () => deleteTrack(track.id)),
    );
    document.body.append(menu);
    const r = menu.getBoundingClientRect();
    menu.style.left = Math.max(6, Math.min(x, window.innerWidth - r.width - 6)) + 'px';
    menu.style.top  = Math.max(6, Math.min(y, window.innerHeight - r.height - 6)) + 'px';
    _ctxMenu = menu;
    document.addEventListener('pointerdown', onCtxAway, true);
    document.addEventListener('keydown', onCtxKey, true);
    window.addEventListener('blur', hideCtxMenu);
  }

  // ── rig master / loop master / input / nudge / cps ───────────────────────
  // Mix-change listeners — fire whenever the rig master or loop master change
  // so the mixer panel's rig channel stays in sync with this panel's controls.
  const mixListeners = new Set();
  function onMixChange(fn) { mixListeners.add(fn); return () => mixListeners.delete(fn); }
  function notifyMix() {
    const snap = {
      rigLevel: model.rigLevel, rigMuted: model.rigMuted, rigLimiter: model.rigLimiter,
      master: model.master, masterMuted: _muted,
    };
    mixListeners.forEach(fn => { try { fn(snap); } catch {} });
  }
  function setRigMuted(on) {
    model.rigMuted = !!on;
    lsSet(RIG_MUTE_KEY, model.rigMuted ? '1' : '0');
    looperAudio.setRigMuted(model.rigMuted);
    refreshRigMuteBtn();
    refreshLooperBtn();
    notifyMix();
  }
  function setRigLevel(v) {
    model.rigLevel = clampRig(v);
    lsSet(RIG_LEVEL_KEY, model.rigLevel);
    looperAudio.setRigLevel(model.rigLevel);
    // Boost territory (>1.0×) force-engages the brickwall: over-unity gain
    // must never reach the DAC unclipped. setRigLimiter refuses to disengage
    // while boosted, so the two rules can't fight.
    if (model.rigLevel > 1 && !model.rigLimiter) setRigLimiter(true);
    if (rigMasterGain && rigMasterGain.value !== String(model.rigLevel)) rigMasterGain.value = String(model.rigLevel);
    syncMiniKnob('master', 'level', model.rigLevel);
    refreshLooperBtn();
    notifyMix();
  }
  function setRigLimiter(on) {
    if (!on && model.rigLevel > 1) on = true;   // forced while boosted — see setRigLevel
    model.rigLimiter = !!on;
    lsSet(RIG_LIMITER_KEY, model.rigLimiter ? '1' : '0');
    looperAudio.setRigLimiter(model.rigLimiter);
    notifyMix();
  }
  function setMuted(on) { _muted = !!on; looperAudio.setMuted(_muted); refreshMuteBtn(); refreshLooperBtn(); notifyMix(); }
  // Auto level — trims the loop bus as layers stack + its own limiter, so a deep
  // stack doesn't need the master pulled down (see looper-level.js).
  let autoLevelCb = null;
  function setAutoLevel(on) {
    model.autoLevel = !!on;
    looperAudio.setAutoLevel(model.autoLevel);
    lsSet(AUTOLEVEL_KEY, model.autoLevel ? '1' : '0');
    if (autoLevelCb) autoLevelCb.checked = model.autoLevel;
  }
  function setMaster(v) {
    model.master = clamp01(v);
    looperAudio.setMaster(model.master);
    lsSet(MASTER_KEY, model.master);
    if (elGain && elGain.value !== String(model.master)) elGain.value = String(model.master);
    notifyMix();
  }
  // The rig signal is the rig's OWN input source (looperAudio), independent of
  // the audio-panel mic: volume + mute land on the monitor + the mix ('rig'
  // source). Raising the level opens the rig capture (a user gesture).
  function setInputVol(v) {
    model.signalLevel = clamp01(v);
    lsSet(SIGLEVEL_KEY, model.signalLevel);
    // Keep the on-screen fader in sync when the write comes from outside it
    // (the signal-path chip's one-click fix).
    if (inputVolSl && inputVolSl.value !== String(model.signalLevel)) inputVolSl.value = String(model.signalLevel);
    looperAudio.setSignalLevel(model.signalLevel, model.deviceId).then(refreshLooperBtn).catch(() => {});
  }
  function setInputMuted(on) {
    model.signalMuted = !!on;
    lsSet(SIGMUTE_KEY, model.signalMuted ? '1' : '0');
    looperAudio.setSignalMuted(model.signalMuted);
    refreshInputMuteBtn();
  }
  // Signal transport (header ▶, the vox play/stop idiom): the live signal
  // only reaches the monitor + mix after an explicit ▶ (which also opens the
  // input capture — a user gesture, so getUserMedia is allowed); stopSignal
  // silences it and releases the input device. The header ■ is stopRig below —
  // the whole-rig stop. Mute stays the cheap mid-set gate; the transport is
  // the "really off" switch. Session-local on purpose: like vox, a fresh page
  // load starts stopped until the performer plays.
  function playSignal() {
    // ▶ with the fader parked at 0 would open a silent capture — apply the
    // same one-click fix as the signal chip so play means audible.
    if (!(model.signalLevel > 0)) setInputVol(INPUT_DEFAULT);
    looperAudio.playSignal(model.deviceId)
      .catch((e) => console.warn('[qualia] rig signal play failed:', e))
      .finally(() => { refreshRigTransport(); refreshLooperBtn(); });
    refreshRigTransport();
  }
  function stopSignal() {
    looperAudio.stopSignal();
    refreshRigTransport();
    refreshLooperBtn();
  }
  // ■ (rig header) — the WHOLE-rig stop. A stopped rig that keeps looping and
  // droning isn't stopped, so beyond the live signal this also cancels a
  // pending count-in, stops every loop voice (they re-lock from the boundary
  // on next ▶), and releases the freeze stack with its fade. A running take is
  // closed too; commitTake auto-plays the finished loop, so that late voice is
  // stopped once the take lands. Mute stays the non-destructive silencer —
  // stop actually stops. Hotkeys / code API / tether keep the signal-only
  // stopSignal above.
  async function stopRig() {
    cancelArming('stopped');
    stopSignal();
    stop();
    freezeClear();
    if (recording) {
      try { await stopRecording(); } catch {}
      stop();
    }
  }
  function refreshRigTransport() {
    if (!btnRigPlay) return;
    const on = looperAudio.isSignalOn();
    btnRigPlay.classList.toggle('playing', on);
    btnRigPlay.title = on
      ? 'Live signal is on'
      : 'Start the live signal — open the input capture and send it to the monitor + mix';
  }
  function refreshChannelsBtn() {
    if (!btnChannels) return;
    btnChannels.textContent = CHANNEL_LABELS[model.channels] || model.channels;
    btnChannels.classList.toggle('active', model.channels !== 'mono');
  }
  function setChannels(mode) {
    model.channels = CHANNEL_MODES.includes(mode) ? mode : 'mono';
    lsSet(CHANNELS_KEY, model.channels);
    looperAudio.setChannels(model.channels);   // reopens capture if live
    refreshChannelsBtn();
  }
  // Interface input level — the dBu that reads 0 dBFS on the rig's input
  // (the interface spec sheet's max instrument-input level). Calibrated NAM
  // captures are scaled against it so they're hit as hard as their creator
  // hit the gear. Hardware, so it lives outside qualems and tones.
  function setInterfaceDbu(v) {
    const n = parseFloat(v);
    model.interfaceDbu = Number.isFinite(n) ? Math.max(-20, Math.min(30, Math.round(n * 2) / 2)) : CAL_DEFAULT_INTERFACE_DBU;
    lsSet(IFACEDBU_KEY, String(model.interfaceDbu));
    looperAudio.setInterfaceLevel(model.interfaceDbu);
    refreshIfaceDbu();
    if (ampLoadedModel) setLoaderMsg('amp', ampSummary(ampLoadedName, ampLoadedModel), false);
  }
  // Pedal sense — see looper-audio.js. The audio side owns the config; this
  // persists it and shows what's coming back so patching is debuggable.
  function setPedalSense(cfg) {
    const s = looperAudio.setPedalSense(cfg);
    lsSet(SENSE_KEY, JSON.stringify({ on: s.on, out: s.out, in: s.in, freq: s.freq, level: s.level, ref: s.ref }));
    refreshPedalSense();
  }
  function refreshPedalSense() {
    const s = looperAudio.getPedalSense?.();
    if (!s || !senseBtn) return;
    senseBtn.classList.toggle('active', s.on);
    senseBtn.textContent = s.on ? 'sense on' : 'sense off';
    if (senseOutEl && document.activeElement !== senseOutEl) senseOutEl.value = String(s.out);
    if (senseInEl && document.activeElement !== senseInEl) senseInEl.value = String(s.in);
    if (senseFreqEl && document.activeElement !== senseFreqEl) senseFreqEl.value = String(s.freq);
    if (senseLevelEl && document.activeElement !== senseLevelEl) senseLevelEl.value = String(s.level);
    if (!senseInfoEl) return;
    let t = '';
    if (s.on) {
      // Fixed-width fields on a line of their own (the element is
      // white-space: pre-wrap), so the readout doesn't re-wrap as the digits
      // change; anything wordy goes on the line below.
      if (s.running) {
        const ret = s.returnDb == null ? '  — ' : String(Math.round(s.returnDb)).padStart(4);
        const pos = s.pos == null ? '  —' : String(Math.round(s.pos * 100)).padStart(3);
        t = `return ${ret} dB · pedal ${pos}%`;
      }
      const tail = [s.maxOut ? `${s.maxOut} outs` : '', s.note].filter(Boolean).join(' · ');
      if (tail) t += (t ? '\n' : '') + tail;
    }
    if (senseInfoEl.textContent !== t) senseInfoEl.textContent = t;
  }
  function refreshIfaceDbu() {
    if (ifaceDbuEl && document.activeElement !== ifaceDbuEl) ifaceDbuEl.value = String(model.interfaceDbu);
  }
  // Nudge (ms): slides every loop window live to compensate record latency.
  function setOffsetMs(v) {
    model.offsetMs = Math.max(-200, Math.min(500, Math.round(Number(v) || 0)));
    looperAudio.setOffsetMs(model.offsetMs);
    lsSet(OFFSET_KEY, model.offsetMs);
    for (const t of model.tracks) renderers.get(t.id)?.invalidate();
    // Re-lock the voices that are playing with the new window (not playAll:
    // a code track stopped by its declaration should stay stopped).
    for (const t of model.tracks) if (looperAudio.isVoicePlaying(t.id)) playVoice(t);
    notifyCode();                              // the Strudel samples are cut from the same window
  }
  function setCps(v) {
    const c = parseFloat(v);
    if (!Number.isFinite(c)) return;
    model.cps = Math.max(0.1, Math.min(4, c));
    if (looperAudio.anyPlaying() && !strudelLive()) playAll();
  }

  // ── qualem snapshot/restore ───────────────────────────────────────────────
  // The looper's device-independent, shareable settings: master out, sync,
  // "start now", nudge, default grid, and free-run cps. Deliberately excludes
  // the recorded loops (PCM is large + session-local — it lives in IndexedDB
  // across reloads and never belongs in a URL/QR-sized qualem), the input
  // deviceId (machine-specific; restored via its own picker), and the tuner
  // setup (temperament / custom cent offsets / ref pitch): that's how the
  // INSTRUMENT is tuned, not part of the performance patch, so it has its own
  // preset library (TUNERPRESETS_KEY) and no qualem operation may touch it.
  // Mirrors the vocoder/harmonizer getConfig/setConfig the qualem system
  // already consumes.
  function getConfig() {
    return {
      master:      model.master,
      sync:        !!model.syncStrudel,
      immediate:   !!model.immediate,
      recordNewTrack: !!model.recordNewTrack,
      autoLevel:   !!model.autoLevel,
      recDelaySec: model.recDelaySec,
      recCountIn:  !!model.recCountIn,
      recTransient: !!model.recTransient,
      offsetMs:    model.offsetMs,
      gridDefault: model.gridDefault,
      retroCycles: model.retroCycles,
      cps:         model.cps,
      strip:       JSON.parse(JSON.stringify(model.strip)),
      channels:    model.channels,
      scopeGain:   model.scopeGain,
      // Which cab IR / amp capture is loaded (pointer by id + display name). The
      // bytes live in IndexedDB (same machine) or the .qualem.zip (cross-machine);
      // setConfig re-selects by id so the tone comes back with the qualem.
      cabFile:     { id: lsGet(CABCUR_KEY, '') || '', name: model.cabName || '' },
      ampFile:     { id: lsGet(AMPCUR_KEY, '') || '', name: model.ampName || '' },
    };
  }
  function setConfig(cfg) {
    if (!cfg || typeof cfg !== 'object') return;
    if (typeof cfg.master === 'number') {
      setMaster(cfg.master);
      if (elGain) elGain.value = String(model.master);   // sync header slider
    }
    if (typeof cfg.offsetMs === 'number') setOffsetMs(cfg.offsetMs);
    if (typeof cfg.cps === 'number')      setCps(cfg.cps);
    if (typeof cfg.sync === 'boolean') {
      model.syncStrudel = cfg.sync;
      lsSet(SYNC_KEY, model.syncStrudel ? '1' : '0');
      looperAudio.setVoicesSynced?.(model.syncStrudel);
    }
    if (typeof cfg.immediate === 'boolean') {
      model.immediate = cfg.immediate;
      lsSet(IMMEDIATE_KEY, model.immediate ? '1' : '0');
    }
    if (typeof cfg.recordNewTrack === 'boolean') {
      model.recordNewTrack = cfg.recordNewTrack;
      lsSet(RECNEW_KEY, model.recordNewTrack ? '1' : '0');
    }
    if (typeof cfg.autoLevel === 'boolean') setAutoLevel(cfg.autoLevel);
    if (typeof cfg.recDelaySec === 'number')   setRecDelay(cfg.recDelaySec);
    if (typeof cfg.recCountIn === 'boolean')   setRecCountIn(cfg.recCountIn);
    if (typeof cfg.recTransient === 'boolean') setRecTransient(cfg.recTransient);
    if (typeof cfg.gridDefault === 'number') {
      model.gridDefault = Math.max(1, Math.min(16, cfg.gridDefault | 0));
      lsSet(GRID_KEY, model.gridDefault);
    }
    if (typeof cfg.retroCycles === 'number') setRetroCycles(cfg.retroCycles);
    if (cfg.strip && typeof cfg.strip === 'object') {
      for (const k of Object.keys(model.strip)) if (cfg.strip[k]) Object.assign(model.strip[k], cfg.strip[k]);
      model.strip.peq.bands = sanitizePeqBands(model.strip.peq.bands);
      looperAudio.setStripConfig(model.strip);
      lsSet(STRIP_KEY, JSON.stringify(model.strip));
      rebuildStrip();
    }
    // cfg.temperament / cfg.customCents / cfg.refPitch (present in qualems
    // saved before the tuner setup moved to its own presets) are deliberately
    // IGNORED: recalling a qualem — or "new" / "random" — must never overwrite
    // how the instrument itself is tuned. Save/load tuner setups via the
    // temperament editor's preset row instead.
    if (typeof cfg.scopeGain === 'number') { setScopeGain(cfg.scopeGain); if (scopeGainSl) scopeGainSl.value = String(model.scopeGain); }
    if (CHANNEL_MODES.includes(cfg.channels)) setChannels(cfg.channels);
    // Re-select the cab IR / amp by id if it's present in the local library
    // (bytes already installed by the bundle importer, or already on this
    // machine). Fire-and-forget; a missing id just leaves the current tone.
    if (cfg.cabFile && typeof cfg.cabFile === 'object') {
      const id = cfg.cabFile.id || '';
      if (id && id !== (lsGet(CABCUR_KEY, '') || '')) selectCab(id).catch?.(() => {});
      else if (!id && (lsGet(CABCUR_KEY, '') || '')) selectCab('');
    }
    if (cfg.ampFile && typeof cfg.ampFile === 'object') {
      const id = cfg.ampFile.id || '';
      // keepTone: the qualem just installed its own strip config — the amp's
      // per-amp tone memory must not overwrite it. The qualem's state becomes
      // the amp's remembered tone instead.
      if (id && id !== (lsGet(AMPCUR_KEY, '') || '')) selectAmp(id, { keepTone: true }).then(() => rememberAmpTone()).catch?.(() => {});
      else if (!id && (lsGet(AMPCUR_KEY, '') || '')) selectAmp('');
    }
    // Repaint the props row so the panel mirrors the applied settings
    // (master slider, nudge, sync/start-now checkboxes) whether or not it's
    // currently open; renderProps re-reads model on the next open anyway.
    if (propsEl) renderProps();
    refreshSyncStatus();
    refreshSyncBtnVisibility();
  }

  // ── track rows UI ─────────────────────────────────────────────────────
  function renderTracks() {
    if (!tracksEl) return;
    for (const r of renderers.values()) r.dispose();
    renderers.clear();
    rowEls.clear();
    tracksEl.innerHTML = '';
    model.tracks.forEach((t, i) => tracksEl.append(buildRow(t, i)));
    model.tracks.forEach((t) => refreshTrackRow(t));

    const addWrap = document.createElement('div');
    addWrap.className = 'looper-add';
    const addBtn = document.createElement('button');
    addBtn.type = 'button'; addBtn.className = 'ctrl-btn'; addBtn.id = 'btn-looper-add';
    addBtn.textContent = '+ track';
    addBtn.title = 'Add a loop track (armed for recording)';
    addBtn.addEventListener('click', addTrack);
    addWrap.append(addBtn);
    tracksEl.append(addWrap);
    _addWrap = addWrap;

    refreshAddBtn();
    refreshArmIndicators();
    syncRenderers();
  }

  function buildRow(track, index) {
    const row = document.createElement('div');
    row.className = 'looper-track';
    row.dataset.id = track.id;

    const head = document.createElement('div');
    head.className = 'looper-track-head';

    // row 1 — arm · name · mute · delete
    const r1 = document.createElement('div');
    r1.className = 'looper-track-row';
    const armBtn = document.createElement('button');
    armBtn.type = 'button'; armBtn.className = 'ctrl-btn looper-arm';
    armBtn.addEventListener('click', () => armTrack(track.id));
    const nameSp = document.createElement('span');
    nameSp.className = 'looper-track-name';
    nameSp.textContent = track.code ? `${index + 1}·${track.code}` : String(index + 1);
    if (track.code) nameSp.title = `Code track — track('${track.code}') in the Strudel editor declares it; removing that line stops it`;
    const muteBtn = document.createElement('button');
    muteBtn.type = 'button'; muteBtn.className = 'ctrl-btn seq-mini-mute looper-track-mute';
    muteBtn.addEventListener('click', () => setTrackMuted(track.id, !track.muted));
    const delBtn = document.createElement('button');
    delBtn.type = 'button'; delBtn.className = 'ctrl-btn looper-track-del';
    delBtn.textContent = '🗑'; delBtn.title = 'Delete this track';
    delBtn.addEventListener('click', () => deleteTrack(track.id));
    r1.append(armBtn, nameSp, muteBtn, delBtn);

    // row 2 — cycles (grid) · length + stretch
    const r2 = document.createElement('div');
    r2.className = 'looper-track-row';
    const gridIn = numInput(track.grid, 1, 64, 1);
    gridIn.addEventListener('change', () => { setTrackGrid(track.id, gridIn.value); gridIn.value = String(track.grid); });
    const lengthIn = numInput(track.buffer ? fmtLen(track.length) : '—', 0.5, 64, 1, true);
    lengthIn.disabled = !track.buffer;
    lengthIn.addEventListener('change', () => {
      let v = parseFloat(lengthIn.value);
      if (!Number.isFinite(v)) { lengthIn.value = track.buffer ? fmtLen(track.length) : '—'; return; }
      v = v < 0.75 ? 0.5 : Math.round(v);
      setTrackLength(track.id, v);
    });
    const lengthStep = stepper(lengthIn, 'change', (delta) => {
      if (!track.buffer) return;
      const cur = track.length;
      setTrackLength(track.id, delta > 0 ? (cur < 1 ? 1 : cur + 1) : (cur > 1 ? cur - 1 : 0.5));
    });
    const half = miniBtn('÷2', () => { if (track.buffer) setTrackLength(track.id, track.length / 2); }, 'Halve length (varispeed)');
    const dbl  = miniBtn('×2', () => { if (track.buffer) setTrackLength(track.id, track.length * 2); }, 'Double length (varispeed)');
    const stretchGrp = document.createElement('span'); stretchGrp.className = 'seq-num-wrap'; stretchGrp.append(half, dbl);
    r2.append(mk('snap', stepper(gridIn, 'change'), 'Snap grid, in Strudel cycles — record IN/OUT and grab land on multiples of this, and it sets the waveform lane width. Not the loop length (that\'s “length”).'),
              mk('length', lengthStep, 'How many Strudel cycles the loop spans (a multiple of snap). Set by how long you recorded, or by retro cyc for a grab.'),
              mk('stretch', stretchGrp, 'Halve / double the length. Varispeed — pitch shifts with speed.'));

    // row 3 — volume · preserve-pitch
    const r3 = document.createElement('div');
    r3.className = 'looper-track-row';
    const volSl = volSlider(track.volume, (v) => setTrackVolume(track.id, v), 'Track playback volume (double-click to reset)', 0.5);
    const panSl = panSlider(track.pan, (v) => setTrackPan(track.id, v));
    const fillBtn = document.createElement('button');
    fillBtn.type = 'button'; fillBtn.className = 'ctrl-btn looper-fill';
    fillBtn.addEventListener('click', () => cycleTrackFitMode(track.id));
    const ppBtn = document.createElement('button');
    ppBtn.type = 'button'; ppBtn.className = 'ctrl-btn looper-pp';
    ppBtn.addEventListener('click', () => setTrackPreserve(track.id, !track.preservePitch));
    const rateEl = document.createElement('span'); rateEl.className = 'looper-track-rate';
    r3.append(mk('vol', volSl),
              mk('pan', panSl, 'Pan this track left / right in the loop mix (double-click to centre). Takes are stereo, so this is a balance: hard left fades the right side out.'),
              mk('fill', fillBtn, 'How the take fills the bar (click to cycle): "once" plays it once at natural pitch then rests; "tile" repeats it (trailing silence trimmed) at natural pitch; "fit" time-stretches it to the length (this is where the pitch vari/keep choice applies).'),
              mk('pitch', ppBtn, 'Only used in "fit": "vari" = varispeed (pitch follows speed); "keep" = pitch-preserving time-stretch (Signalsmith).'),
              mk('speed', rateEl, 'Playback speed vs the recorded take. 1.00× plays at its natural length (once/tile). In "fit" + "vari", anything off 1.00× is pitch-shifted by the shown semitones; "keep" stretches without pitch shift.'));

    head.append(r1, r2, r3);

    const canvas = document.createElement('canvas');
    canvas.className = 'looper-track-canvas';
    canvas.title = 'Right-click (two-finger tap) for trim / delete';
    canvas.addEventListener('contextmenu', (e) => { e.preventDefault(); showTrackMenu(track, e.clientX, e.clientY); });

    row.append(head, canvas);

    const renderer = createLooperRenderer({
      canvas,
      getView: () => viewForTrack(track),
      getRecordView: () => (recording && model.armedTrackId === track.id) ? looperAudio.getLiveView() : { recording: false },
    });
    renderers.set(track.id, renderer);
    rowEls.set(track.id, { row, canvas, gridIn, lengthIn, half, dbl, volSl, panSl, muteBtn, armBtn, ppBtn, fillBtn, rateEl });

    return row;
  }

  // ── global props row (cps · nudge · input · sync) ─────────────────────────
  function renderProps() {
    if (!propsEl) return;
    propsEl.innerHTML = '';

    const cpsIn = numInput(model.cps, 0.1, 4, 0.05, true);
    cpsIn.addEventListener('input', () => setCps(cpsIn.value));

    const nudgeIn = numInput(model.offsetMs, -200, 500, 5);
    nudgeIn.addEventListener('change', () => { setOffsetMs(nudgeIn.value); nudgeIn.value = String(model.offsetMs); });

    const retroIn = numInput(model.retroCycles, 1, 64, 1);
    retroIn.addEventListener('change', () => { setRetroCycles(retroIn.value); retroIn.value = String(model.retroCycles); });

    const syncCb = document.createElement('input');
    syncCb.type = 'checkbox'; syncCb.checked = !!model.syncStrudel;
    syncCb.addEventListener('change', () => {
      model.syncStrudel = !!syncCb.checked;
      lsSet(SYNC_KEY, model.syncStrudel ? '1' : '0');
      looperAudio.setVoicesSynced?.(model.syncStrudel);
      refreshSyncStatus();
      refreshSyncBtnVisibility();
    });
    const syncWrap = document.createElement('label');
    syncWrap.className = 'seq-prop seq-prop-check';
    syncWrap.title = 'Lock record IN/OUT and loop playback to the Strudel cycle grid. Off = free capture, set cps + length manually.';
    const syncLabel = document.createElement('span'); syncLabel.className = 'seq-prop-label'; syncLabel.textContent = 'sync strudel';
    syncStatusEl = document.createElement('span'); syncStatusEl.className = 'seq-sync-status';
    syncWrap.append(syncCb, syncLabel, syncStatusEl);

    // "start now" — drop in immediately at the current Strudel phase instead of
    // waiting for the next cycle block to come round to the loop head.
    const immCb = document.createElement('input');
    immCb.type = 'checkbox'; immCb.checked = !!model.immediate;
    immCb.addEventListener('change', () => {
      model.immediate = !!immCb.checked;
      lsSet(IMMEDIATE_KEY, model.immediate ? '1' : '0');
    });
    const immWrap = document.createElement('label');
    immWrap.className = 'seq-prop seq-prop-check';
    immWrap.title = 'Play starts immediately at the current position within the Strudel cycle, rather than waiting for the next block of cycles to start at the loop head.';
    const immLabel = document.createElement('span'); immLabel.className = 'seq-prop-label'; immLabel.textContent = 'start now';
    immWrap.append(immCb, immLabel);

    // "rec → new" — record is additive by default (lands in a fresh armed
    // track, like grab); off = the old replace-the-armed-take behavior.
    const recNewCb = document.createElement('input');
    recNewCb.type = 'checkbox'; recNewCb.checked = !!model.recordNewTrack;
    recNewCb.addEventListener('change', () => {
      model.recordNewTrack = !!recNewCb.checked;
      lsSet(RECNEW_KEY, model.recordNewTrack ? '1' : '0');
    });
    const recNewWrap = document.createElement('label');
    recNewWrap.className = 'seq-prop seq-prop-check';
    recNewWrap.title = 'Record adds a new track: an armed take is kept and the recording lands in a fresh armed track (a blank armed track is reused). Off = record replaces the armed take.';
    const recNewLabel = document.createElement('span'); recNewLabel.className = 'seq-prop-label'; recNewLabel.textContent = 'rec → new';
    recNewWrap.append(recNewCb, recNewLabel);

    // "auto lvl" — loop-bus auto trim + limiter (on by default).
    autoLevelCb = document.createElement('input');
    autoLevelCb.type = 'checkbox'; autoLevelCb.checked = !!model.autoLevel;
    autoLevelCb.addEventListener('change', () => setAutoLevel(autoLevelCb.checked));
    const autoLevelWrap = document.createElement('label');
    autoLevelWrap.className = 'seq-prop seq-prop-check';
    autoLevelWrap.title = 'Auto level: as loops stack, gently trim the loop bus (1/N^0.35 over the audible tracks) and catch peaks on the loop bus\'s own limiter, so a deep stack stays level and never ducks the live instrument. Off = raw sum (the rig limiter still guards clipping).';
    const autoLevelLabel = document.createElement('span'); autoLevelLabel.className = 'seq-prop-label'; autoLevelLabel.textContent = 'auto lvl';
    autoLevelWrap.append(autoLevelCb, autoLevelLabel);

    propsEl.append(
      mk('cps', stepper(cpsIn, 'input'), 'Cycles per second when sync is off (Strudel\'s clock drives it when synced).'),
      mk('nudge ms', stepper(nudgeIn, 'change'), 'Slide all loops into the pocket. + pulls a late take earlier to compensate record latency.'),
      mk('retro cyc', stepper(retroIn, 'change'), 'Block size for “grab”, in cycles: grab takes every consecutive audible block of this size back from the last downbeat (as much as the 40 s buffer holds). New tracks snap to this too.'),
      syncWrap,
      immWrap,
      recNewWrap,
      autoLevelWrap,
    );
    refreshSyncStatus();
  }

  // ── signal subpanel (rig signal level + mute + scope) ─────────────────────
  // The rig signal is the rig's own input source (looperAudio): its fader
  // (gated by mute) lands on the speakers AND the mix ('rig' source — visuals +
  // recording), POST-fader, so muting pulls it from the mix. The scope reads the
  // capture PRE-fader, so the raw input stays visible even when muted. Built
  // once; the scope self-drives a rAF while the panel is open.
  function renderSignal() {
    if (!signalCtrls || signalCtrls.children.length) return;
    inputVolSl = volSlider(model.signalLevel, setInputVol,
      'Rig signal level — your guitar through the speakers AND into the mix (visuals + recording) at this level, like a channel strip. Muting/lowering it pulls the signal from the mix; the scope still shows the raw input. Raising it can feed back on speakers (fine on headphones / an interface). Double-click to reset.',
      INPUT_DEFAULT);
    inputMuteBtn = miniBtn('mute', () => setInputMuted(!model.signalMuted));
    inputMuteBtn.classList.add('seq-mini-mute');
    signalCtrls.append(inputVolSl, inputMuteBtn);
    refreshInputMuteBtn();
  }

  // ── scope display gain (visual magnifier; NOT audio gain) ──────────────────
  // The IN/OUT scopes are short by default to save real estate, so a small
  // signal can vanish. This slider vertically magnifies the trace only — it
  // never touches the audio or the dB readout (which always reflects true peak).
  let scopeGainSl = null;
  function buildScopeGain() {
    const wrap = document.getElementById('rig-scope-gain-wrap');
    if (!wrap || wrap.children.length) return;
    const lab = document.createElement('span');
    lab.className = 'rig-scope-gain-lab'; lab.textContent = '◹';
    lab.title = 'Scope display gain — magnifies the IN/OUT traces visually only (no audio change)';
    scopeGainSl = document.createElement('input');
    scopeGainSl.type = 'range'; scopeGainSl.min = '0.5'; scopeGainSl.max = '6'; scopeGainSl.step = '0.1';
    scopeGainSl.className = 'rig-scope-gain';
    scopeGainSl.setAttribute('value', '1.8');   // double-click-to-reset default
    scopeGainSl.value = String(model.scopeGain);
    scopeGainSl.title = lab.title;
    scopeGainSl.addEventListener('input', () => setScopeGain(scopeGainSl.value));
    wrap.append(lab, scopeGainSl);
  }
  function setScopeGain(v) {
    const g = parseFloat(v);
    if (!Number.isFinite(g)) return;
    model.scopeGain = Math.max(0.5, Math.min(6, g));
    lsSet(SCOPEGAIN_KEY, model.scopeGain);
    if (scopeGainSl && scopeGainSl.value !== String(model.scopeGain)) scopeGainSl.value = String(model.scopeGain);
  }

  // ── live input scope (oscilloscope) ───────────────────────────────────────
  // Draws the captured input's time-domain waveform when the mic source is
  // live, else a faint idle trace so the panel still looks alive. Allocation-
  // free: one reused Uint8Array sized to the analyser's fftSize.
  let scope2d = null, scopeBuf = null, scopeRAF = 0, scopeStatN = 0;
  let scopeOut2d = null, scopeOutBuf = null;
  // The mini board's signal block (built with the board): IN/OUT canvases + dB.
  let miniSig = null, miniSigStat = null, miniScopeIn = null, miniScopeOut = null;
  let miniScopeIn2d = null, miniScopeOut2d = null;
  function sizeCanvas(cv) {
    if (!cv) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const w = cv.clientWidth || 360, h = cv.clientHeight || 36;
    cv.width  = Math.max(1, Math.round(w * dpr));
    cv.height = Math.max(1, Math.round(h * dpr));
  }
  function sizeScope() {
    sizeCanvas(scopeCanvas); sizeCanvas(scopeOutCanvas);
    if (miniScopeIn) { sizeCanvas(miniScopeIn); sizeCanvas(miniScopeOut); }
  }
  // Trace one analyser's time-domain waveform across the canvas; returns the
  // TRUE peak |sample| (pre display-gain) so the caller can flag real clipping.
  // The vertical scale folds in model.scopeGain — a VISUAL-only magnifier so the
  // (now short) scopes stay legible — and clamps the trace inside the canvas so a
  // boosted wave smears against the rails instead of drawing off-screen.
  // Scope tracing (traceWave/idleTrace) lives in scope-draw.js, shared with the
  // deck panel's realtime scope. The rig passes model.scopeGain as the visual
  // magnifier (its IN/OUT scopes run short); the deck draws true-scale.
  // The input level readout — the signal subhead's in full mode, the mini
  // board's signal block in mini (only the visible view's scopes are drawn).
  function setSignalStatus(peak, clip) {
    const el = model.mini ? miniSigStat : signalStat;
    if (!el) return;
    miniSig?.classList.toggle('clip', !!clip && model.mini);
    if (peak == null) { el.textContent = 'input off'; el.style.color = ''; return; }
    if (clip) { el.textContent = 'clip'; el.style.color = 'var(--pink)'; return; }
    const db = peak > 0.0003 ? Math.round(20 * Math.log10(peak)) : -99;
    el.textContent = db <= -99 ? '−∞ dB' : `${db} dB`;
    el.style.color = '';
  }
  // Both scope painters take the target canvas, so the mini board's signal
  // block draws the same IN/OUT traces (same analysers, same buffers, same
  // display gain) into its own small canvases.
  function drawScope(cv = scopeCanvas, g = scope2d) {
    if (!cv || !g) return;
    const W = cv.width, H = cv.height, mid = H / 2;
    g.clearRect(0, 0, W, H);
    const C = rigColors();
    g.lineWidth = 1;
    g.strokeStyle = C.axis;
    g.beginPath(); g.moveTo(0, mid); g.lineTo(W, mid); g.stroke();

    // The rig's own capture analyser (pre-fader) — shows the raw rig input
    // whenever capture is open (signal up, buffer on, or recording), even when
    // the signal is muted out of the mix. Idle trace otherwise.
    const an = looperAudio.getCaptureAnalyser?.();
    if (an) {
      const n = an.fftSize;
      if (!scopeBuf || scopeBuf.length !== n) scopeBuf = new Uint8Array(n);
      an.getByteTimeDomainData(scopeBuf);
      const peak = traceWave(g, scopeBuf, n, W, mid, model.scopeGain || 1);
      const clip = peak > 0.985;
      g.lineWidth = Math.max(1, Math.round(window.devicePixelRatio || 1));
      g.strokeStyle = clip ? C.clip : C.in;
      g.stroke();
      if (scopeStatN++ % 6 === 0) setSignalStatus(peak, clip);
    } else {
      idleTrace(g, W, mid);
      if (scopeStatN++ % 6 === 0) setSignalStatus(null, false);
    }
  }
  // Output scope — the full rig output (channel strip signal + loop bus, post
  // master level/mute): what's going to the speakers. The theme's accent, so
  // it reads apart from the input above it (the cyan token); pink on clip. The input scope
  // owns the dB readout, so this one is trace-only.
  function drawScopeOut(cv = scopeOutCanvas, g = scopeOut2d) {
    if (!cv || !g) return;
    const W = cv.width, H = cv.height, mid = H / 2;
    g.clearRect(0, 0, W, H);
    const C = rigColors();
    g.lineWidth = 1;
    g.strokeStyle = C.axis;
    g.beginPath(); g.moveTo(0, mid); g.lineTo(W, mid); g.stroke();

    const an = looperAudio.getOutputAnalyser?.();
    if (an) {
      const n = an.fftSize;
      if (!scopeOutBuf || scopeOutBuf.length !== n) scopeOutBuf = new Uint8Array(n);
      an.getByteTimeDomainData(scopeOutBuf);
      const peak = traceWave(g, scopeOutBuf, n, W, mid, model.scopeGain || 1);
      g.lineWidth = Math.max(1, Math.round(window.devicePixelRatio || 1));
      g.strokeStyle = peak > 0.985 ? C.clip : C.out;
      g.stroke();
    } else {
      idleTrace(g, W, mid);
    }
  }
  function startScope() {
    if (scopeRAF || (!scopeCanvas && !scopeOutCanvas && !miniScopeIn)) return;
    if (!scope2d && scopeCanvas) scope2d = scopeCanvas.getContext('2d');
    if (!scopeOut2d && scopeOutCanvas) scopeOut2d = scopeOutCanvas.getContext('2d');
    sizeScope();
    const loop = () => {
      scopeRAF = requestAnimationFrame(loop);
      // Full mode draws its scopes even when collapsed (dB readout); mini mode
      // draws the board's small signal block instead.
      if (!model.mini) { drawScope(); drawScopeOut(); }
      else drawMiniSignal();
      if (model.tunerOn) {
        const now = performance.now();
        if (now - _tunerLastMs >= TUNER_INTERVAL_MS) { _tunerLastMs = now; updateTuner(); }
        drawStrobe();   // every frame for smooth strobe motion
      }
    };
    scopeRAF = requestAnimationFrame(loop);
  }
  function stopScope() {
    if (scopeRAF) cancelAnimationFrame(scopeRAF);
    scopeRAF = 0;
  }
  if (typeof ResizeObserver !== 'undefined') {
    const ro = new ResizeObserver(() => { if (scopeRAF) sizeScope(); });
    if (scopeCanvas) ro.observe(scopeCanvas);
    if (scopeOutCanvas) ro.observe(scopeOutCanvas);
  }
  // One consistent section-collapse mechanism (signal / strip / loop): each
  // subhead's leading chevron toggles .collapsed on its <section>, CSS hides
  // everything below the subhead, and the chevron mirrors ▾/▸. Per-feature
  // toggles (tune / frz ▾ / util ▸) keep governing their own nodes inside an
  // expanded body.
  function applySectionCollapse(sectionEl, btn, collapsed) {
    if (sectionEl) sectionEl.classList.toggle('collapsed', collapsed);
    if (btn) { btn.textContent = collapsed ? '▸' : '▾'; btn.classList.toggle('collapsed', collapsed); }
  }

  // Auto-fit the panel height to its content. Runs on every section
  // show/hide/collapse toggle, so a freshly-expanded section is on screen at
  // once — no hunting for it below the fold. Clamped to the viewport below
  // the panel's top; when even the fitted height can't hold everything, the
  // #rig-sections column still scrolls and the toggled section is brought
  // into view. A manual drag-resize is honoured until the next toggle re-fits.
  function autosizeRig(showEl) {
    if (!panel || panel.style.display === 'none' || model.mini) return;
    const top = panel.getBoundingClientRect().top;
    panel.style.height = 'auto';
    panel.style.minHeight = '0';
    const need = panel.getBoundingClientRect().height;   // natural content height
    const max = Math.max(160, window.innerHeight - top - 8);
    panel.style.height = `${Math.ceil(Math.min(need, max))}px`;
    if (showEl) requestAnimationFrame(() => showEl.scrollIntoView({ block: 'nearest' }));
  }

  // Signal section (scopes + tuner + temper + freeze cfg). The scope rAF
  // keeps running while collapsed so the dB readout in the always-visible
  // subhead stays live; re-size on expand since a hidden canvas has zero
  // client width. (Key kept as `scopesOpen` — the scopes were this body's
  // main content before the whole section collapsed as one.)
  function applyScopesCollapse() {
    const open = !!model.scopesOpen;
    applySectionCollapse(rigSignalEl, btnScopeCollapse, !open);
    if (open && scopeRAF) sizeScope();
  }
  function toggleScopesCollapse() {
    model.scopesOpen = !model.scopesOpen;
    lsSet(SCOPESOPEN_KEY, model.scopesOpen ? '1' : '0');
    applyScopesCollapse();
    autosizeRig(model.scopesOpen ? rigSignalEl : null);
  }
  // A feature toggle inside a collapsed signal body (tune, frz ▾) would
  // otherwise appear to do nothing — expand the section so it shows. No-op in
  // mini mode: the sections are hidden there, so expanding would only flip
  // (and persist) what the FULL view looks like on the next switch.
  function expandSignalSection() { if (!model.mini && !model.scopesOpen) toggleScopesCollapse(); }

  // Strip zone sections (drive / tone / space) — each collapses independently.
  function applyZoneCollapse(zone) {
    applySectionCollapse(zoneSections[zone], zoneChevrons[zone], !!model.zoneCollapsed[zone]);
  }
  function toggleZoneCollapse(zone) {
    model.zoneCollapsed[zone] = !model.zoneCollapsed[zone];
    lsSet(ZONECOLLAPSE_KEYS[zone], model.zoneCollapsed[zone] ? '1' : '0');
    applyZoneCollapse(zone);
    autosizeRig(model.zoneCollapsed[zone] ? null : zoneSections[zone]);
  }

  // The `strip` header tab — one chevron over all four zone sections. They're
  // siblings in the scroll column (so every subhead can stick), not children,
  // so the fold rides a panel-level class instead of the shared .collapsed rule.
  function applyStripFold() {
    panel?.classList.toggle('strip-collapsed', !!model.stripFolded);
    if (btnStripCollapse) {
      btnStripCollapse.textContent = model.stripFolded ? '▸' : '▾';
      btnStripCollapse.classList.toggle('collapsed', !!model.stripFolded);
    }
  }
  function toggleStripFold() {
    model.stripFolded = !model.stripFolded;
    lsSet(STRIPFOLD_KEY, model.stripFolded ? '1' : '0');
    applyStripFold();
    autosizeRig(model.stripFolded ? null : zoneSections.drive);
  }

  // ── collapsed-section header toggles ───────────────────────────────────────
  // A folded section still has to be playable mid-set, so each subhead carries
  // the on/off buttons of the stages it's hiding (CSS shows the row only while
  // that section is collapsed). The `strip` header carries the primary
  // pedals — the knob pedals of the mini pedalboard plus amp · cab.
  // The per-pedal gates are subcomponents of their drive (they render inside
  // its box and only run while it's engaged) — they don't earn top-level pills.
  const HEAD_TOGGLE_STAGES = {
    strip: ['earth', 'metal', 'amp', 'cab', 'spring', 'delay', 'reverb'],
    drive: ['octave', 'earth', 'metal', 'boost', 'boostSat', 'boostMid', 'boostBloom', 'boostEp'],
    tone:  ['amp', 'eq', 'cab'],
    space: ['spring', 'delay', 'reverb'],
    util:  ['geq', 'comp', 'hpf', 'gate', 'peq'],
  };
  const headChips = new Map();   // stage id -> chip button[]
  function buildHeadToggles() {
    if (headChips.size) return;
    for (const [key, ids] of Object.entries(HEAD_TOGGLE_STAGES)) {
      const host = headToggleEls[key];
      if (!host) continue;
      host.innerHTML = '';
      for (const id of ids) {
        const stage = STRIP_SCHEMA.find(s => s.id === id);
        if (!stage?.toggle) continue;
        const b = document.createElement('button');
        b.type = 'button'; b.className = 'ctrl-btn rig-head-chip';
        b.textContent = stage.chip || stage.name;
        b.title = `Enable / bypass ${stage.name === 'gate' && stage.parent ? `${stage.parent} gate` : stage.name}`;
        b.addEventListener('click', (e) => { e.stopPropagation(); stripToggle(id, !model.strip[id].on); });
        host.append(b);
        if (!headChips.has(id)) headChips.set(id, []);
        headChips.get(id).push(b);
      }
    }
  }
  function refreshHeadToggles() {
    for (const [id, btns] of headChips) {
      const on = !!model.strip[id]?.on;
      for (const b of btns) b.classList.toggle('active', on);
    }
  }

  // ── loop bar: record-arm modes (delay · count-in · transient) ──────────────
  // These live in the loop subhead rather than the props row so they stay put
  // when the tracks are folded away — same reasoning as the collapsed-section
  // toggles above, and they belong beside the ● they modify.
  const REC_DELAY_STEPS = [0, 1, 2, 4];
  let loopChipDelay = null, loopChipCount = null, loopChipTrans = null;
  function buildLoopHeadToggles() {
    const host = document.getElementById('rig-loop-toggles');
    if (!host || host.children.length) return;
    const chip = (title, fn) => {
      const b = document.createElement('button');
      b.type = 'button'; b.className = 'ctrl-btn rig-head-chip'; b.title = title;
      b.addEventListener('click', (e) => { e.stopPropagation(); fn(); });
      host.append(b);
      return b;
    };
    loopChipDelay = chip('Delayed record — ● starts the take this many seconds later, so you can get both hands back on the instrument. Free-run only (synced to Strudel, the cycle grid owns the IN point). Click to cycle off / 1s / 2s / 4s.',
      () => { const i = REC_DELAY_STEPS.indexOf(model.recDelaySec); setRecDelay(REC_DELAY_STEPS[(i < 0 ? 1 : i + 1) % REC_DELAY_STEPS.length]); });
    loopChipCount = chip('Count-in — two short pips through the rig output while the delay runs, so you can hear the IN point coming.',
      () => setRecCountIn(!model.recCountIn));
    loopChipTrans = chip('Transient start — ● starts listening and the loop\'s IN point lands on your first note. Free-run only.',
      () => setRecTransient(!model.recTransient));
    refreshLoopHeadToggles();
  }
  function refreshLoopHeadToggles() {
    if (!loopChipDelay) return;
    const free = !syncOn();          // both modes are free-run only
    const d = model.recDelaySec || 0;
    loopChipDelay.textContent = d > 0 ? `dly ${d}s` : 'dly';
    loopChipDelay.classList.toggle('active', free && d > 0);
    loopChipDelay.disabled = !free;
    loopChipCount.textContent = '♪';
    loopChipCount.classList.toggle('active', free && d > 0 && model.recCountIn);
    loopChipCount.disabled = !free || d <= 0;
    loopChipTrans.textContent = 'trns';
    loopChipTrans.classList.toggle('active', free && model.recTransient);
    loopChipTrans.disabled = !free;
  }
  function setRecDelay(sec) {
    const v = Math.max(0, Math.min(8, Number(sec) || 0));
    model.recDelaySec = v;
    lsSet(RECDELAY_KEY, String(v));
    refreshLoopHeadToggles();
  }
  function setRecCountIn(on) {
    model.recCountIn = !!on;
    lsSet(RECCOUNTIN_KEY, model.recCountIn ? '1' : '0');
    refreshLoopHeadToggles();
  }
  function setRecTransient(on) {
    model.recTransient = !!on;
    lsSet(RECTRANSIENT_KEY, model.recTransient ? '1' : '0');
    refreshLoopHeadToggles();
  }

  // ── channel strip UI ──────────────────────────────────────────────────────
  let _stripTimer = null;
  function persistStrip() {
    if (_stripTimer) clearTimeout(_stripTimer);
    _stripTimer = setTimeout(() => { _stripTimer = null; lsSet(STRIP_KEY, JSON.stringify(model.strip)); }, 200);
  }
  function stripSet(stage, param, v) {
    model.strip[stage][param] = v;
    looperAudio.setStripParam(stage, param, v);
    syncStripCtl(stage, param, v);   // full-mode slider (no-ops if strip UI unbuilt)
    syncMiniKnob(stage, param, v);   // mini knob — independent of the full strip UI
    persistStrip();
    if (TONE_STAGES.includes(stage)) rememberAmpTone();
  }
  // Mirror a model value back onto its on-screen slider + readout. Called by
  // stripSet so knob/MIDI nudges (which go straight to the model) visibly move the
  // control. No-ops when the strip UI isn't built (panel/subpanel closed) — the
  // value is already in the model, so buildCtl picks it up on next build. The
  // slider's own `input` handler also routes through stripSet, but writing the
  // same value back is idempotent.
  function syncStripCtl(stage, param, v) {
    if (!rigSectionsEl) return;
    const sl = rigSectionsEl.querySelector(`.rig-ctl input[data-stage="${stage}"][data-param="${param}"]`);
    if (!sl) return;
    sl.value = String(v);
    const valEl = sl.parentElement?.querySelector('.rig-ctl-val');
    if (valEl) {
      const p = STRIP_SCHEMA.find(s => s.id === stage)?.params?.find(q => q.id === param);
      const fmt = p?.fmt || (x => (+x).toFixed(2));
      valEl.textContent = fmt(parseFloat(sl.value));
    }
  }
  function stripToggle(stage, on) {
    model.strip[stage].on = !!on;
    looperAudio.setStripEnabled(stage, !!on);
    refreshStripStages();
    syncMiniLed(stage, !!on);
    persistStrip();
    if (TONE_STAGES.includes(stage)) rememberAmpTone();
    // A toggle whose stage box isn't on screen (strip hidden, zone collapsed —
    // e.g. driven from a MIDI pad or hotkey) would otherwise change the sound
    // with zero visual feedback. Mini mode is covered by its pedal LEDs.
    if (panel && panel.style.display !== 'none' && !model.mini) {
      const box = panel.querySelector(`.rig-stage[data-stage="${stage}"]`);
      if (!box || !box.offsetParent) showRigToast(`${stage} ${on ? 'on' : 'off'}`, 1500);
    }
    if (on) showLatencyNote(stage);
    updateLatencyReadout();
  }

  // ── latency notes + readout ────────────────────────────────────────────────
  // Three stages carry real signal delay when ON (drive oversampling, comp
  // lookahead) — everything else in the chain is zero-latency. A transient
  // note reminds the performer at the moment of enabling one, and the strip
  // subhead shows a live estimate (browser output path + enabled-stage delay).
  const LATENCY_NOTE_REASON = {
    earth: '4× oversampling',
    metal: '2 shapers, 4× oversampled',
    comp:  'compressor lookahead',
    boostMid:   '2× oversampled clip',
    boostBloom: '2× oversampled clip',
    boostEp:    '2× oversampled clip',
    boostSat:   '2× oversampled soft clip',
  };
  let _latToastEl = null, _latToastTimer = null;
  const _latDefaultTitle = latencyEl ? latencyEl.title : null;
  // Generic transient toast inside the rig panel — the one feedback surface
  // that's visible whatever sections are hidden/collapsed (latency notes,
  // status mirrored out of a hidden loop subhead, pedal toggles whose stage
  // box isn't on screen).
  function showRigToast(text, holdMs = 4000) {
    if (!text || !panel) return;
    if (!_latToastEl) {
      _latToastEl = document.createElement('div');
      _latToastEl.className = 'rig-latency-toast';
      panel.append(_latToastEl);
    }
    _latToastEl.textContent = text;
    _latToastEl.classList.add('show');
    if (_latToastTimer) clearTimeout(_latToastTimer);
    _latToastTimer = setTimeout(() => { _latToastTimer = null; _latToastEl.classList.remove('show'); }, holdMs);
  }
  function showLatencyNote(stage) {
    if (!panel) return;
    const sr = looperAudio.getLatencyInfo?.()?.sampleRate || 48000;
    // Octave: the dry path adds nothing — only the octave voices trail the
    // note (the filter bank's rise time, measured by check-qualia-octave).
    if (stage === 'octave') {
      showRigToast('octave: dry adds no latency — the octave voice trails ~10 ms on low notes, ~2–5 ms in the mids');
      return;
    }
    const reason = LATENCY_NOTE_REASON[stage];
    if (!reason) return;
    const ms = Math.round(stageLatencySeconds(stage, sr) * 1000);
    if (!ms) return;
    const label = BOOST_VOICES.includes(stage) ? STRIP_SCHEMA.find(s => s.id === stage)?.name || stage : stage;
    showRigToast(`${label} adds ~${ms} ms latency (${reason}) — bypassing removes it`);
  }
  function updateLatencyReadout() {
    if (!latencyEl) return;
    const info = looperAudio.getLatencyInfo?.();
    if (!info) { latencyEl.textContent = ''; return; }
    const ms = (s) => Math.round((s || 0) * 1000);
    // outputLatency (full path to the device) supersedes baseLatency where the
    // browser reports it; input capture buffering is invisible to JS, so this
    // is a floor, not the full round trip.
    const out = ms(Math.max(info.outputSec, info.baseSec));
    const fx = ms(info.graphSec);
    let text = `~${out}ms out` + (fx ? ` +${fx}ms fx` : '');
    if (info.resampled) {
      const k = (hz) => `${Math.round(hz / 100) / 10}k`;
      text += ` · resampling ${k(info.inputSampleRate)}→${k(info.sampleRate)}`;
      latencyEl.title = `Input device runs at ${info.inputSampleRate} Hz but the output runs at ${info.sampleRate} Hz — the browser is resampling the mic stream, adding latency. Set both to the same rate in the OS sound settings (Audio MIDI Setup on macOS).`;
    } else if (_latDefaultTitle != null) {
      latencyEl.title = _latDefaultTitle;
    }
    latencyEl.classList.toggle('warn', !!info.resampled);
    latencyEl.textContent = text;
  }
  // Refresh once a second while the strip subpanel is open (outputLatency and
  // the capture state drift as devices settle / open / close).
  let _latTimer = null;
  // Amp input meter — peak-hold (1.5 s) readout in the amp stage's header.
  let ampInEl = null, _ampInTimer = null, _ampInHold = -120, _ampInHoldAt = 0;
  function updateAmpInput() {
    if (!ampInEl) return;
    const db = looperAudio.getAmpInputPeakDb?.();
    if (db == null) { if (ampInEl.textContent) ampInEl.textContent = ''; _ampInHold = -120; return; }
    const now = performance.now();
    if (db >= _ampInHold || now - _ampInHoldAt > 1500) { _ampInHold = db; _ampInHoldAt = now; }
    const v = _ampInHold;
    ampInEl.textContent = v < -60 ? 'in —' : `in ${v > 0 ? '+' : ''}${v.toFixed(0)} dB`;
    ampInEl.style.color = v > 0 ? '#ff5a5a' : v > -6 ? '#e8b34a' : '';
  }
  function refreshLatencyLoop() {
    if (model.stripOpen && !_latTimer) {
      updateLatencyReadout();
      _latTimer = setInterval(updateLatencyReadout, 1000);
      _ampInTimer = setInterval(() => { updateAmpInput(); refreshPedalSense(); }, 100);
    } else if (!model.stripOpen && _latTimer) {
      clearInterval(_latTimer); _latTimer = null;
      clearInterval(_ampInTimer); _ampInTimer = null;
    }
  }
  function refreshStripStages() {
    if (!rigSectionsEl) return;
    for (const stage of STRIP_SCHEMA) {
      if (!stage.toggle) continue;
      // Query the whole section column so stages in every group (zone
      // sections or utility) get their on/off state synced.
      const box = rigSectionsEl.querySelector(`.rig-stage[data-stage="${stage.id}"]`);
      if (!box) continue;
      const on = !!model.strip[stage.id].on;
      box.classList.toggle('on', on);
      const tg = box.querySelector('.rig-stage-toggle');
      if (tg) { tg.textContent = on ? 'on' : 'off'; tg.classList.toggle('active', on); }
    }
    refreshHeadToggles();   // the collapsed-section header mirrors of the same toggles
    peqRepaint?.();   // the peq curve dims when its stage is bypassed
  }
  // Build one strip-stage box (head + toggle + param controls). `collapsible`
  // off (main row) gives every stage a fixed footprint so positions never shift
  // mid-performance — muscle memory over space-saving; the utility drawer keeps
  // per-stage collapse since it's the modular "tuck away" group.
  function buildStripStage(stage, { collapsible = true, nested = false } = {}) {
    const box = document.createElement('div');
    box.className = 'rig-stage' + (nested ? ' rig-substage' : ''); box.dataset.stage = stage.id;
    const head = document.createElement('div'); head.className = 'rig-stage-head';
    const nameEl = document.createElement('span'); nameEl.className = 'rig-stage-name'; nameEl.textContent = stage.name;

    let chev = null;
    if (collapsible) {
      const collapsed = !!model.strip[stage.id]?.collapsed;
      if (collapsed) box.classList.add('collapsed');
      chev = document.createElement('button');
      chev.type = 'button'; chev.className = 'ctrl-btn rig-stage-chev';
      chev.textContent = collapsed ? '▸' : '▾';
      chev.title = 'Collapse / expand';
      const toggleCollapse = (e) => {
        if (e) { if (e.target.closest('.rig-stage-toggle')) return; e.stopPropagation(); }
        const c = box.classList.toggle('collapsed');
        chev.textContent = c ? '▸' : '▾';
        if (!model.strip[stage.id]) model.strip[stage.id] = {};
        model.strip[stage.id].collapsed = c;
        persistStrip();
      };
      chev.addEventListener('click', toggleCollapse);
      head.addEventListener('click', toggleCollapse);
    } else {
      head.classList.add('rig-stage-head-fixed');
    }

    if (stage.toggle) {
      const tg = document.createElement('button');
      tg.type = 'button'; tg.className = 'ctrl-btn rig-stage-toggle';
      tg.title = `Enable / bypass ${stage.name}`;
      // Flag the stages that add real signal delay when enabled.
      const latMs = Math.round(stageLatencySeconds(stage.id) * 1000);
      if (latMs) tg.title += ` — on adds ~${latMs} ms latency (${LATENCY_NOTE_REASON[stage.id] || 'group delay'})`;
      tg.addEventListener('click', () => stripToggle(stage.id, !model.strip[stage.id].on));
      if (chev) head.append(chev, tg, nameEl); else head.append(tg, nameEl);
    } else {
      box.classList.add('on');   // non-toggle stages (trim, vol, pan) are always active
      if (chev) head.append(chev, nameEl); else head.append(nameEl);
    }

    // Amp: a live peak readout of what reaches the capture (after gain × cal).
    if (stage.id === 'amp') {
      ampInEl = document.createElement('span');
      ampInEl.className = 'rig-amp-in';
      ampInEl.style.cssText = 'margin-left:auto;font-size:0.6rem;opacity:0.75;font-variant-numeric:tabular-nums;';
      ampInEl.title = 'Peak level reaching the amp capture (after gain and calibration). Captures are trained up to 0 dBFS — past that the model is guessing, not behaving like the amp. Back off the boosts or the amp gain if this sits in the red.';
      head.append(ampInEl);
    }
    box.append(head);
    if (stage.params) {
      for (const p of stage.params) box.append(buildCtl(stage.id, p));
    }
    if (stage.loader) box.append(buildCabLoader());
    if (stage.ampLoader) box.append(buildAmpLoader());
    if (stage.peq) box.append(buildPeqEditor());
    // Built-in sub-stages (the drives' own noise gates) render inside the box.
    for (const subId of stage.sub || []) {
      const sub = STRIP_SCHEMA.find(s => s.id === subId);
      if (sub) box.append(buildStripStage(sub, { collapsible: false, nested: true }));
    }
    return box;
  }
  function buildStripUI() {
    if (!zoneBodies.drive || zoneBodies.drive.children.length) return;
    // Main stages land in their zone's section body (drive / tone / space, in
    // schema = chain order); util stages go to the utility section after its
    // static input-mode box. 'sub' stages are built by their parent.
    for (const stage of STRIP_SCHEMA) {
      if (stage.group === 'sub') continue;
      if (stage.group === 'util') stripUtilBody?.append(buildStripStage(stage, { collapsible: true }));
      else zoneBodies[stage.cluster]?.append(buildStripStage(stage, { collapsible: false }));
    }
    buildToneUI();   // tone-zone subhead preset controls (built once; survives rebuilds)
    buildHeadToggles();
    refreshStripStages();
  }
  // Utility section — same .collapsed mechanism as every other section (the
  // key keeps its historical "open" polarity).
  function applyStripUtil() {
    applySectionCollapse(zoneSections.util, btnStripUtil, !model.stripUtilOpen);
  }
  function toggleStripUtil() {
    model.stripUtilOpen = !model.stripUtilOpen;
    lsSet(STRIPUTIL_KEY, model.stripUtilOpen ? '1' : '0');
    applyStripUtil();
    autosizeRig(model.stripUtilOpen ? zoneSections.util : null);
  }
  // One labelled slider bound to model.strip[stageId][p.id].
  function buildCtl(stageId, p) {
    const row = document.createElement('div'); row.className = 'rig-ctl';
    const lab = document.createElement('span'); lab.className = 'rig-ctl-label'; lab.textContent = p.label;
    const sl = document.createElement('input');
    sl.type = 'range'; sl.min = String(p.min); sl.max = String(p.max); sl.step = String(p.step);
    // Tag the slider so external setters (knob/MIDI nudges via stripSet) can find
    // it and keep the on-screen control in sync — otherwise a knob-driven change
    // moves the audio but not the slider, reading as "nothing happened".
    sl.dataset.stage = stageId; sl.dataset.param = p.id;
    // The `value` ATTRIBUTE is the default the global double-click-to-reset reads
    // (page-init.js, via input.defaultValue); the `.value` PROPERTY below carries
    // the live/persisted value. Set the attribute first so it survives.
    const def = STRIP_DEFAULTS[stageId]?.[p.id];
    if (def != null) { sl.setAttribute('value', String(def)); sl.title = 'double-click to reset to default'; }
    sl.value = String(model.strip[stageId][p.id]);
    const val = document.createElement('span'); val.className = 'rig-ctl-val';
    const fmt = p.fmt || (v => (+v).toFixed(2));
    val.textContent = fmt(parseFloat(sl.value));
    sl.addEventListener('input', () => { const v = parseFloat(sl.value); val.textContent = fmt(v); stripSet(stageId, p.id, v); });
    row.append(lab, sl, val);
    return row;
  }

  // ── parametric EQ editor (peq stage) ──────────────────────────────────────
  // ReaEQ-style surgical EQ: a log-frequency response canvas with draggable
  // band handles, plus a compact control row for the selected band. Drag a
  // handle to move freq/gain (freq/Q for the gainless pass/notch types), wheel
  // to sweep Q, double-click a handle to toggle its band, double-click empty
  // canvas to place the next free band there. The curve is the browser's own
  // filter math — prototype BiquadFilterNodes in a dormant OfflineAudioContext
  // queried via getFrequencyResponse — so what you see is exactly what the rig
  // strip does. Paints on demand only (never a rAF loop).
  const PEQ_TYPE_LABELS = { peak: 'peak', loshelf: 'lo shelf', hishelf: 'hi shelf', lopass: 'lo pass', hipass: 'hi pass', notch: 'notch' };
  const PEQ_GAINLESS = { lopass: true, hipass: true, notch: true };
  const PEQ_FMIN = 20, PEQ_FMAX = 20000, PEQ_DB_VIEW = 18;
  const PEQ_QMIN = 0.1, PEQ_QMAX = 36;
  const peqFto01 = (f) => Math.log(Math.max(PEQ_FMIN, Math.min(PEQ_FMAX, f)) / PEQ_FMIN) / Math.log(PEQ_FMAX / PEQ_FMIN);
  const peq01toF = (x) => PEQ_FMIN * Math.pow(PEQ_FMAX / PEQ_FMIN, Math.max(0, Math.min(1, x)));
  const peqQto01 = (q) => Math.log(Math.max(PEQ_QMIN, Math.min(PEQ_QMAX, q)) / PEQ_QMIN) / Math.log(PEQ_QMAX / PEQ_QMIN);
  const peq01toQ = (x) => PEQ_QMIN * Math.pow(PEQ_QMAX / PEQ_QMIN, Math.max(0, Math.min(1, x)));
  const fmtHzS = (f) => f >= 1000 ? `${(f / 1000).toFixed(f >= 9950 ? 1 : 2)}k` : `${Math.round(f)}`;
  let peqRepaint = null;   // live editor's paint(); refreshStripStages calls it on toggles

  // Prototype filters for the response curve — lazy, shared, never rendered.
  const PEQ_RESP_N = 160;
  let _peqRespProto = null, _peqRespFreqs = null, _peqRespMag = null, _peqRespPhase = null, _peqRespAcc = null;
  function ensurePeqResp() {
    if (_peqRespProto) return true;
    try {
      const octx = new OfflineAudioContext(1, 128, 48000);
      _peqRespProto = Array.from({ length: PEQ_BAND_COUNT }, () => octx.createBiquadFilter());
      _peqRespFreqs = new Float32Array(PEQ_RESP_N);
      for (let i = 0; i < PEQ_RESP_N; i++) _peqRespFreqs[i] = peq01toF(i / (PEQ_RESP_N - 1));
      _peqRespMag = new Float32Array(PEQ_RESP_N);
      _peqRespPhase = new Float32Array(PEQ_RESP_N);
      _peqRespAcc = new Float32Array(PEQ_RESP_N);
    } catch { _peqRespProto = null; return false; }
    return true;
  }

  function buildPeqEditor() {
    const bands = () => model.strip.peq.bands;
    const PEQ_DEFS = defaultPeqBands();
    let sel = Math.max(0, bands().findIndex(b => b.on));

    const wrap = document.createElement('div');
    wrap.className = 'rig-peq';

    const canvas = document.createElement('canvas');
    canvas.className = 'rig-peq-canvas';
    canvas.title = 'Drag a band handle: ←→ frequency, ↑↓ gain (Q for pass/notch bands). Wheel = Q. Double-click a handle to toggle its band; double-click empty space to place a new band. Grey spectrum = signal into the peq, pink = after it (live while the rig capture is open).';

    // Band chips (only active bands show, plus the selection) + add/on/type.
    const chips = document.createElement('div');
    chips.className = 'rig-peq-chips';
    const chipEls = [];
    for (let i = 0; i < PEQ_BAND_COUNT; i++) {
      const c = document.createElement('button');
      c.type = 'button'; c.className = 'ctrl-btn rig-peq-chip'; c.textContent = String(i + 1);
      c.title = `Select band ${i + 1}`;
      c.addEventListener('click', () => { sel = i; syncCtls(); paint(); });
      chips.append(c); chipEls.push(c);
    }
    const addBtn = document.createElement('button');
    addBtn.type = 'button'; addBtn.className = 'ctrl-btn rig-peq-chip rig-peq-add'; addBtn.textContent = '+';
    addBtn.title = 'Add a band (or double-click empty canvas to place one)';
    addBtn.addEventListener('click', () => {
      const bs = bands();
      const free = bs.findIndex(b => !b.on);
      if (free < 0) return;
      bs[free].on = true;
      sel = free;
      commit();
    });
    const onBtn = document.createElement('button');
    onBtn.type = 'button'; onBtn.className = 'ctrl-btn rig-peq-onbtn';
    onBtn.title = 'Enable / disable the selected band';
    onBtn.addEventListener('click', () => { bands()[sel].on = !bands()[sel].on; commit(); });
    const typeSel = document.createElement('select');
    typeSel.className = 'rig-lib-select rig-peq-type';
    typeSel.title = 'Filter type for the selected band';
    for (const [id, label] of Object.entries(PEQ_TYPE_LABELS)) {
      const o = document.createElement('option'); o.value = id; o.textContent = label;
      typeSel.append(o);
    }
    typeSel.addEventListener('change', () => { bands()[sel].type = typeSel.value; commit(); });
    chips.append(addBtn, onBtn, typeSel);

    // Selected-band sliders. freq + Q ride 0..1 log-mapped sliders; the
    // dataset.reset values (updated per selection) keep the global
    // double-click-to-reset behavior honest for the mapped scales.
    function ctlRow(label, min, max, step, title) {
      const row = document.createElement('div'); row.className = 'rig-ctl';
      const lab = document.createElement('span'); lab.className = 'rig-ctl-label'; lab.textContent = label;
      const sl = document.createElement('input');
      sl.type = 'range'; sl.min = String(min); sl.max = String(max); sl.step = String(step);
      if (title) sl.title = title;
      const val = document.createElement('span'); val.className = 'rig-ctl-val';
      row.append(lab, sl, val);
      return { row, sl, val };
    }
    const fr = ctlRow('freq', 0, 1, 0.001, 'Band frequency — double-click to reset');
    const gr = ctlRow('gain', -24, 24, 0.1, 'Band gain (dB) — ignored by pass/notch bands');
    const qr = ctlRow('Q', 0, 1, 0.001, 'Bandwidth — higher Q is narrower (surgical); shelves ignore Q');
    fr.sl.addEventListener('input', () => { bands()[sel].freq = Math.round(peq01toF(parseFloat(fr.sl.value))); commit(); });
    gr.sl.addEventListener('input', () => { bands()[sel].gain = parseFloat(gr.sl.value); commit(); });
    qr.sl.addEventListener('input', () => { bands()[sel].q = Math.round(peq01toQ(parseFloat(qr.sl.value)) * 100) / 100; commit(); });

    wrap.append(canvas, chips, fr.row, gr.row, qr.row);

    function syncCtls() {
      const bs = bands();
      for (let i = 0; i < chipEls.length; i++) {
        // Dormant bands stay hidden until placed (dbl-click / +) — except the
        // selection, which lingers dimmed so a just-disabled band can be re-armed.
        chipEls[i].style.display = (bs[i].on || i === sel) ? '' : 'none';
        chipEls[i].classList.toggle('active', i === sel);
        chipEls[i].classList.toggle('on', !!bs[i].on);
      }
      addBtn.style.display = bs.some(b => !b.on) ? '' : 'none';
      const b = bs[sel];
      onBtn.textContent = b.on ? 'on' : 'off';
      onBtn.classList.toggle('active', !!b.on);
      typeSel.value = b.type;
      fr.sl.value = String(peqFto01(b.freq)); fr.val.textContent = `${fmtHzS(b.freq)}Hz`;
      gr.sl.value = String(b.gain);           gr.val.textContent = (+b.gain).toFixed(1);
      qr.sl.value = String(peqQto01(b.q));    qr.val.textContent = (+b.q).toFixed(2);
      fr.sl.dataset.reset = String(peqFto01(PEQ_DEFS[sel].freq));
      gr.sl.dataset.reset = '0';
      qr.sl.dataset.reset = String(peqQto01(PEQ_DEFS[sel].q));
    }
    function commit() {
      stripSet('peq', 'bands', bands());
      syncCtls();
      paint();
    }

    // ── response canvas ──
    // Live pre/post-peq spectrum overlay (ReaEQ/Pro-Q style). Reused float
    // buffers; the analyser FFT only runs when read, and only while the rig
    // capture is open and the canvas is visible.
    let specBufPre = null, specBufPost = null;
    const SPEC_TOP_DB = -12, SPEC_BOT_DB = -90;
    function traceSpectrum(g, analyser, buf, W, H) {
      analyser.getFloatFrequencyData(buf);
      const sr = analyser.context.sampleRate || 48000;
      const bins = analyser.frequencyBinCount;
      g.beginPath();
      for (let x = 0; x <= W; x += 2) {
        const f = peq01toF(x / W);
        const db = buf[Math.min(bins - 1, Math.round((f / (sr / 2)) * bins))];
        const y = Math.max(0, Math.min(H, ((SPEC_TOP_DB - db) / (SPEC_TOP_DB - SPEC_BOT_DB)) * H));
        if (x === 0) g.moveTo(x, y); else g.lineTo(x, y);
      }
    }
    function paint() {
      if (!canvas.isConnected) return;
      const cw = canvas.clientWidth, chh = canvas.clientHeight;
      if (!cw || !chh) return;
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      const W = Math.round(cw * dpr), H = Math.round(chh * dpr);
      if (canvas.width !== W || canvas.height !== H) { canvas.width = W; canvas.height = H; }
      const g = canvas.getContext('2d');
      const css = getComputedStyle(document.documentElement);
      const col = (v, fb) => (css.getPropertyValue(v) || '').trim() || fb;
      const cCyan = col('--cyan', '#22d3ee'), cMuted = col('--muted', '#9b96c4'), cText = col('--text', '#e7e9ff');
      const cPink = col('--pink', '#ff7ae6');
      const stageOn = !!model.strip.peq.on;
      const midY = H / 2, dbScale = midY / PEQ_DB_VIEW;
      g.clearRect(0, 0, W, H);

      // grid: octave-ish verticals + dB horizontals
      g.strokeStyle = 'rgba(155,150,196,0.14)'; g.lineWidth = 1;
      const FREQ_GRID = [[50, '50'], [100, '100'], [200, '200'], [500, '500'], [1000, '1k'], [2000, '2k'], [5000, '5k'], [10000, '10k']];
      for (const [f] of FREQ_GRID) {
        const x = peqFto01(f) * W;
        g.beginPath(); g.moveTo(x, 0); g.lineTo(x, H); g.stroke();
      }
      for (const db of [-12, -6, 6, 12]) {
        const y = midY - db * dbScale;
        g.beginPath(); g.moveTo(0, y); g.lineTo(W, y); g.stroke();
      }
      g.strokeStyle = 'rgba(155,150,196,0.35)';
      g.beginPath(); g.moveTo(0, midY); g.lineTo(W, midY); g.stroke();
      g.fillStyle = cMuted; g.font = `${Math.round(8 * dpr)}px monospace`; g.globalAlpha = 0.7;
      for (const [f, label] of FREQ_GRID) g.fillText(label, peqFto01(f) * W + 2 * dpr, H - 3 * dpr);
      g.fillText('+12', 2 * dpr, midY - 12 * dbScale + 8 * dpr);
      g.fillText('-12', 2 * dpr, midY + 12 * dbScale - 3 * dpr);
      g.globalAlpha = 1;

      // live spectrum behind the curve — pre-peq as a filled area, post-peq as
      // a line, so cuts/boosts read directly against the incoming signal
      const taps = looperAudio.getPeqAnalysers?.();
      if (taps) {
        const bins = taps.pre.frequencyBinCount;
        if (!specBufPre || specBufPre.length !== bins) {
          specBufPre = new Float32Array(bins);
          specBufPost = new Float32Array(bins);
        }
        traceSpectrum(g, taps.pre, specBufPre, W, H);
        g.lineTo(W, H); g.lineTo(0, H); g.closePath();
        g.fillStyle = 'rgba(155,150,196,0.16)';
        g.fill();
        traceSpectrum(g, taps.post, specBufPost, W, H);
        g.strokeStyle = cPink; g.lineWidth = 1 * dpr; g.globalAlpha = 0.75;
        g.stroke();
        g.globalAlpha = 1;
      }

      // composite response of the enabled bands
      const bs = bands();
      if (ensurePeqResp()) {
        _peqRespAcc.fill(0);
        let any = false;
        for (let i = 0; i < PEQ_BAND_COUNT; i++) {
          const b = bs[i];
          if (!b || !b.on) continue;
          const p = _peqRespProto[i];
          p.type = PEQ_TYPES[b.type] || 'peaking';
          p.frequency.value = b.freq; p.Q.value = b.q; p.gain.value = b.gain;
          p.getFrequencyResponse(_peqRespFreqs, _peqRespMag, _peqRespPhase);
          for (let j = 0; j < PEQ_RESP_N; j++) {
            _peqRespAcc[j] += 20 * Math.log10(Math.max(_peqRespMag[j], 1e-6));
          }
          any = true;
        }
        g.strokeStyle = cCyan; g.lineWidth = 1.6 * dpr;
        g.globalAlpha = stageOn ? 1 : 0.35;
        g.beginPath();
        for (let j = 0; j < PEQ_RESP_N; j++) {
          const x = (j / (PEQ_RESP_N - 1)) * W;
          const y = Math.max(1, Math.min(H - 1, midY - _peqRespAcc[j] * dbScale));
          if (j === 0) g.moveTo(x, y); else g.lineTo(x, y);
        }
        g.stroke();
        if (any && stageOn) {   // subtle fill toward 0 dB
          g.globalAlpha = 0.10;
          g.lineTo(W, midY); g.lineTo(0, midY); g.closePath();
          g.fillStyle = cCyan; g.fill();
        }
        g.globalAlpha = 1;
      }

      // band handles
      for (let i = 0; i < PEQ_BAND_COUNT; i++) {
        const b = bs[i];
        if (!b || !b.on) continue;
        const hx = peqFto01(b.freq) * W;
        const hy = PEQ_GAINLESS[b.type] ? midY : Math.max(4, Math.min(H - 4, midY - b.gain * dbScale));
        const r = (i === sel ? 5.5 : 4) * dpr;
        g.globalAlpha = stageOn ? 1 : 0.4;
        g.beginPath(); g.arc(hx, hy, r, 0, Math.PI * 2);
        g.fillStyle = i === sel ? cCyan : 'rgba(155,150,196,0.55)';
        g.fill();
        g.fillStyle = cText; g.font = `${Math.round(8 * dpr)}px monospace`;
        g.fillText(String(i + 1), hx + r + 2 * dpr, hy - r);
        g.globalAlpha = 1;
      }
    }

    // ── canvas interactions ──
    const hitBand = (ex, ey) => {
      const rct = canvas.getBoundingClientRect();
      const x = ex - rct.left, y = ey - rct.top;
      const midY = rct.height / 2, dbScale = midY / PEQ_DB_VIEW;
      let best = -1, bestD = 14;   // 14 CSS px grab radius
      const bs = bands();
      for (let i = 0; i < PEQ_BAND_COUNT; i++) {
        const b = bs[i];
        if (!b || !b.on) continue;
        const hx = peqFto01(b.freq) * rct.width;
        const hy = PEQ_GAINLESS[b.type] ? midY : midY - b.gain * dbScale;
        const d = Math.hypot(x - hx, y - hy);
        if (d < bestD) { bestD = d; best = i; }
      }
      return best;
    };
    let drag = null;   // { pid, band, y0, q0 }
    canvas.addEventListener('pointerdown', (e) => {
      if (e.button !== undefined && e.button !== 0) return;
      const i = hitBand(e.clientX, e.clientY);
      if (i >= 0) {
        sel = i;
        drag = { pid: e.pointerId, band: i, y0: e.clientY, q0: bands()[i].q };
        try { canvas.setPointerCapture(e.pointerId); } catch {}
        syncCtls(); paint();
      }
      e.preventDefault();
    });
    canvas.addEventListener('pointermove', (e) => {
      if (!drag || e.pointerId !== drag.pid) return;
      const rct = canvas.getBoundingClientRect();
      const b = bands()[drag.band];
      b.freq = Math.round(peq01toF((e.clientX - rct.left) / rct.width));
      if (PEQ_GAINLESS[b.type]) {
        // vertical drag sweeps Q for the gainless types (narrower = up)
        b.q = Math.round(Math.max(PEQ_QMIN, Math.min(PEQ_QMAX, drag.q0 * Math.pow(2, (drag.y0 - e.clientY) / 40))) * 100) / 100;
      } else {
        const midY = rct.height / 2, dbScale = midY / PEQ_DB_VIEW;
        const db = (midY - (e.clientY - rct.top)) / dbScale;
        b.gain = Math.round(Math.max(-PEQ_DB_VIEW, Math.min(PEQ_DB_VIEW, db)) * 10) / 10;
      }
      commit();
    });
    const dragEnd = (e) => {
      if (!drag || e.pointerId !== drag.pid) return;
      drag = null;
      try { canvas.releasePointerCapture(e.pointerId); } catch {}
    };
    canvas.addEventListener('pointerup', dragEnd);
    canvas.addEventListener('pointercancel', dragEnd);
    canvas.addEventListener('dblclick', (e) => {
      const i = hitBand(e.clientX, e.clientY);
      const bs = bands();
      if (i >= 0) { bs[i].on = !bs[i].on; sel = i; commit(); return; }
      const free = bs.findIndex(b => !b.on);
      if (free < 0) return;
      const rct = canvas.getBoundingClientRect();
      const b = bs[free];
      b.on = true;
      b.type = 'peak';
      b.freq = Math.round(peq01toF((e.clientX - rct.left) / rct.width));
      const midY = rct.height / 2, dbScale = midY / PEQ_DB_VIEW;
      b.gain = Math.round(Math.max(-PEQ_DB_VIEW, Math.min(PEQ_DB_VIEW, (midY - (e.clientY - rct.top)) / dbScale)) * 10) / 10;
      sel = free;
      commit();
    });
    canvas.addEventListener('wheel', (e) => {
      e.preventDefault();
      const b = bands()[sel];
      if (!b) return;
      b.q = Math.round(Math.max(PEQ_QMIN, Math.min(PEQ_QMAX, b.q * Math.pow(2, e.deltaY < 0 ? 0.12 : -0.12))) * 100) / 100;
      commit();
    }, { passive: false });

    // Spectrum animation loop — runs only while the canvas is laid out
    // (visible); self-stops when the drawer/panel hides it (clientWidth → 0)
    // and the ResizeObserver below restarts it. Frames are halved (~30 fps on
    // a 60 Hz display) and each tick is a cheap no-op unless the rig capture
    // is open (no analysers → nothing to animate; the static curve stays put).
    let specRaf = 0, specSkip = false;
    function specLoop() {
      specRaf = 0;
      if (!canvas.isConnected || !canvas.clientWidth) return;
      specSkip = !specSkip;
      if (!specSkip && looperAudio.getPeqAnalysers?.()) paint();
      specRaf = requestAnimationFrame(specLoop);
    }
    function startSpecLoop() { if (!specRaf) specRaf = requestAnimationFrame(specLoop); }

    // Repaint when the drawer/stage box (re)opens or the panel is resized —
    // the canvas goes 0-width while hidden, so paint() no-ops until then.
    if (typeof ResizeObserver !== 'undefined') {
      new ResizeObserver(() => { paint(); startSpecLoop(); }).observe(canvas);
    }
    peqRepaint = paint;
    syncCtls();
    // First paint happens via the ResizeObserver once the canvas lays out.
    return wrap;
  }

  // ── amp / cab file libraries ───────────────────────────────────────────────
  // A few uploaded IRs / amp captures are kept in IndexedDB (heavy bytes/model)
  // plus a lightweight localStorage index (id + name) so the picker lists them
  // without loading every blob. The library IS the "file browser": load a file
  // once and it stays a click away — no re-upload to switch between a few. (The
  // browser sandbox can't list a real folder; a Chromium-only directory picker
  // via showDirectoryPicker is a possible future add.) misc id = `cab:`/`amp:`
  // + filename, so re-loading the same name overwrites instead of duplicating.
  function lsGetJSON(k) { try { const v = localStorage.getItem(k); const a = v ? JSON.parse(v) : []; return Array.isArray(a) ? a : []; } catch { return []; } }
  function lsSetJSON(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} }
  function libAdd(key, id, name) {
    const list = lsGetJSON(key).filter((e) => e && e.id !== id);
    list.unshift({ id, name });
    lsSetJSON(key, list.slice(0, LIB_MAX));
  }
  function libRemove(key, id) {
    lsSetJSON(key, lsGetJSON(key).filter((e) => e && e.id !== id));
  }
  // Build one loader row: [load] [▼ saved files] [✕ remove]. `kind` differs only
  // in labels/accept/keys, so cab + amp share this builder.
  function buildLibLoader(kind) {
    const cab = kind === 'cab';
    const row = document.createElement('div'); row.className = 'rig-ctl rig-cab-load';
    const file = document.createElement('input');
    file.type = 'file'; file.accept = cab ? 'audio/*,.wav' : '.json,.nam,.aidax,application/json'; file.style.display = 'none';
    file.addEventListener('change', () => { const f = file.files && file.files[0]; if (f) (cab ? loadCabFile(f) : loadAmpFile(f)); file.value = ''; });
    const btn = document.createElement('button');
    btn.type = 'button'; btn.className = 'ctrl-btn'; btn.textContent = cab ? 'load IR' : 'load amp';
    btn.title = cab
      ? 'Load a cabinet / reverb impulse response (WAV) from disk — it’s saved to the picker so you can switch back without re-uploading'
      : 'Load a neural amp capture (NAM .nam — WaveNet or LSTM — or GuitarML / AIDA-X JSON) from disk — it’s saved to the picker so you can switch back without re-uploading';
    btn.addEventListener('click', () => file.click());
    const sel = document.createElement('select');
    sel.className = 'rig-lib-select';
    sel.title = cab ? 'Saved IRs — pick one to load instantly' : 'Saved amp captures — pick one to load instantly';
    sel.dataset.help = sel.title;   // fallback tooltip when nothing is selected
    sel.addEventListener('change', () => (cab ? selectCab(sel.value) : selectAmp(sel.value)));
    const del = document.createElement('button');
    del.type = 'button'; del.className = 'ctrl-btn'; del.textContent = '✕';
    del.title = cab ? 'Remove the selected IR from the picker' : 'Remove the selected amp from the picker';
    del.addEventListener('click', () => (cab ? removeCab(sel.value) : removeAmp(sel.value)));
    if (!cab && !looperAudio.isAmpCapable?.()) { btn.disabled = true; btn.title = 'Neural amp needs AudioWorklet support'; }
    if (cab) cabSelEl = sel; else ampSelEl = sel;
    // Level-match toggle — lives with the capture controls, not the tone knobs,
    // because it's a property of which capture is loaded.
    let norm = null, cal = null;
    if (!cab) {
      norm = document.createElement('button');
      norm.type = 'button'; norm.className = 'ctrl-btn'; norm.textContent = 'norm';
      norm.title = 'Level-match this capture to a common loudness, so swapping captures '
                 + 'doesn’t jump level. Uses the loudness the capture declares (NAM only) — '
                 + 'the lvl knob stays yours. Off = the capture’s own level.';
      norm.addEventListener('click', () => setAmpNorm(!model.strip.amp.norm));
      ampNormBtn = norm;
      cal = document.createElement('button');
      cal.type = 'button'; cal.className = 'ctrl-btn'; cal.textContent = 'cal';
      cal.title = 'Input calibration (on by default): scales your signal into the capture by '
                + '(interface dBu − the capture’s declared input dBu), so it’s hit exactly as hard '
                + 'as its creator hit the real amp — a clean amp stays clean. Set your interface '
                + 'level in utility → input. Captures that declare no input level are left alone.';
      cal.addEventListener('click', () => setAmpCal(model.strip.amp.cal === false));
      ampCalBtn = cal;
    }
    // Per-loader result line. A capture that can't load has to say so HERE —
    // the looper's status line is in another subpanel and is easy to miss.
    const msg = document.createElement('span');
    msg.className = 'rig-lib-msg';
    if (cab) cabMsgEl = msg; else ampMsgEl = msg;
    // load + remove on the top line; the picker (sel) flex-wraps to a full-width
    // line beneath them, so it has room to show the saved file's full name.
    row.append(file, btn, del);
    if (norm) row.append(norm);
    if (cal) row.append(cal);
    row.append(sel, msg);
    if (cab) renderCabLib(); else { renderAmpLib(); syncAmpNorm(); syncAmpCal(); }
    return row;
  }
  // Toggle capture level-matching. Straight to the model + audio rather than via
  // stripSet, whose slider/knob mirroring is built for numeric params.
  function setAmpNorm(on) {
    model.strip.amp.norm = !!on;
    looperAudio.setStripParam('amp', 'norm', !!on);
    persistStrip();
    syncAmpNorm();
    rememberAmpTone();
  }
  // Toggle input calibration — same direct path as norm.
  function setAmpCal(on) {
    model.strip.amp.cal = !!on;
    looperAudio.setStripParam('amp', 'cal', !!on);
    persistStrip();
    syncAmpCal();
    rememberAmpTone();
  }
  function syncAmpCal() {
    if (!ampCalBtn) return;
    const on = model.strip.amp.cal !== false;
    ampCalBtn.classList.toggle('active', on);
    ampCalBtn.setAttribute('aria-pressed', String(on));
    if (ampLoadedModel) setLoaderMsg('amp', ampSummary(ampLoadedName, ampLoadedModel), false);
  }
  function syncAmpNorm() {
    if (!ampNormBtn) return;
    const on = !!model.strip.amp.norm;
    ampNormBtn.classList.toggle('active', on);
    ampNormBtn.setAttribute('aria-pressed', String(on));
    // Restate the loaded capture so the trim it's getting stays visible.
    if (ampLoadedModel) setLoaderMsg('amp', ampSummary(ampLoadedName, ampLoadedModel), false);
  }
  // Report a load result next to the loader that produced it, and mirror
  // failures to the console so they're greppable after the fact.
  function setLoaderMsg(kind, text, isError) {
    const el = kind === 'cab' ? cabMsgEl : ampMsgEl;
    if (el) { el.textContent = text || ''; el.classList.toggle('err', !!isError); }
    if (isError) console.warn(`[qualia] ${kind}: ${text}`);
    if (text) setStatus(`${kind === 'cab' ? 'IR' : 'amp'}: ${text}`);
  }
  // Repaint a picker's options from its localStorage index, selecting the current.
  function renderLib(sel, libKey, curKey, emptyTxt) {
    if (!sel) return;
    const list = lsGetJSON(libKey);
    const cur = lsGet(curKey, '') || '';
    sel.innerHTML = '';
    const none = document.createElement('option');
    none.value = ''; none.textContent = list.length ? emptyTxt.have : emptyTxt.empty;
    sel.append(none);
    for (const e of list) {
      const o = document.createElement('option'); o.value = e.id; o.textContent = e.name;
      sel.append(o);
    }
    sel.value = cur && list.some((e) => e.id === cur) ? cur : '';
    // Tooltip mirrors the selected filename (the collapsed select may ellipsize
    // a long name); fall back to the help text when nothing is loaded.
    const selName = list.find((e) => e.id === sel.value)?.name;
    sel.title = selName || sel.dataset.help || '';
  }
  let cabSelEl = null, ampSelEl = null, cabMsgEl = null, ampMsgEl = null, ampNormBtn = null, ampCalBtn = null;
  // The capture currently in the strip, so toggling `norm` can restate its trim.
  let ampLoadedModel = null, ampLoadedName = '';
  function buildCabLoader() { return buildLibLoader('cab'); }
  function buildAmpLoader() { return buildLibLoader('amp'); }
  function renderCabLib() { renderLib(cabSelEl, CABLIB_KEY, CABCUR_KEY, { have: 'no IR', empty: 'no saved IRs' }); }
  function renderAmpLib() { renderLib(ampSelEl, AMPLIB_KEY, AMPCUR_KEY, { have: 'no amp', empty: 'no saved amps' }); }

  async function loadCabFile(file) {
    try {
      const bytes = await file.arrayBuffer();
      const ok = await looperAudio.setCabIRBytes(bytes);
      if (!ok) { setLoaderMsg('cab', 'decode failed — expected a WAV impulse response', true); return; }
      const id = `cab:${file.name}`;
      model.cabName = file.name; lsSet(CABNAME_KEY, model.cabName); lsSet(CABCUR_KEY, id);
      if (loopStore.isAvailable()) loopStore.putMisc({ id, name: file.name, bytes }).catch(() => {});
      libAdd(CABLIB_KEY, id, file.name); renderCabLib();
      setLoaderMsg('cab', file.name, false);
      rememberAmpTone();   // the cab choice rides the selected amp's tone
    } catch (e) { setLoaderMsg('cab', `load failed — ${e?.message || e}`, true); }
  }
  // Switch to a saved IR (or unload when '' is chosen). Library entry stays.
  async function selectCab(id) {
    if (!id) {
      looperAudio.clearCabIR();
      model.cabName = ''; lsSet(CABNAME_KEY, ''); lsSet(CABCUR_KEY, ''); renderCabLib();
      setLoaderMsg('cab', '', false);
      rememberAmpTone();   // the cab choice rides the selected amp's tone
      return;
    }
    if (!loopStore.isAvailable()) return;
    try {
      const rec = await loopStore.getMisc(id);
      if (!rec || !rec.bytes) { setLoaderMsg('cab', 'missing — removed', true); removeCab(id); return; }
      const ok = await looperAudio.setCabIRBytes(rec.bytes);
      if (!ok) { setLoaderMsg('cab', 'decode failed', true); return; }
      model.cabName = rec.name || ''; lsSet(CABNAME_KEY, model.cabName); lsSet(CABCUR_KEY, id); renderCabLib();
      setLoaderMsg('cab', model.cabName, false);
      rememberAmpTone();   // the cab choice rides the selected amp's tone
    } catch (e) { setLoaderMsg('cab', `load failed — ${e?.message || e}`, true); }
  }
  function removeCab(id) {
    if (!id) return;
    const wasCur = (lsGet(CABCUR_KEY, '') || '') === id;
    libRemove(CABLIB_KEY, id);
    if (loopStore.isAvailable()) loopStore.deleteMisc(id).catch(() => {});
    if (wasCur) { looperAudio.clearCabIR(); model.cabName = ''; lsSet(CABNAME_KEY, ''); lsSet(CABCUR_KEY, ''); }
    renderCabLib();
  }

  // One-line description of what actually loaded, so it's obvious which backend
  // ran and — for a NAM container — which submodel was picked.
  function ampSummary(name, parsed) {
    const bits = [name];
    if (parsed.type === 'wavenet') {
      const ch = parsed.arrays.map((a) => a.C).join('/');
      const layers = parsed.arrays.reduce((n, a) => n + a.layers.length, 0);
      bits.push(`NAM WaveNet ${ch}-ch · ${layers} layers`);
      if (parsed.container) bits.push(`widest of ${parsed.container.of} submodels`);
    } else {
      bits.push(`${parsed.hidden}-cell LSTM`);
      if (parsed.experimental) bits.push('experimental');
    }
    // What was captured, when the file declares it — it's what drives the
    // first-select cab/eq defaulting, so it should never be invisible.
    if (parsed.gearType) {
      bits.push(isFullRigGearType(parsed.gearType) ? `${parsed.gearType} (full rig)` : parsed.gearType);
    }
    // Captures are trained at wildly different output levels. Say what this one
    // is, and — when norm is on — exactly how much gain it's getting, so the
    // trim is never something that happens invisibly.
    if (parsed.loudnessDb != null) {
      const db = 20 * Math.log10(parsed.normTrim || 1);
      bits.push(model.strip.amp.norm
        ? `${parsed.loudnessDb.toFixed(1)} dB capture · norm ${db >= 0 ? '+' : ''}${db.toFixed(1)} dB`
        : `${parsed.loudnessDb.toFixed(1)} dB capture`);
    } else if (model.strip.amp.norm) {
      bits.push('no declared loudness — not level-matched');
    }
    // Input calibration — what level the capture was trained at and the exact
    // correction being applied, so the drive into the model is never a mystery.
    if (Number.isFinite(parsed.inputLevelDbu)) {
      const calOn = model.strip.amp.cal !== false;
      const db = 20 * Math.log10(calTrimFor(parsed.inputLevelDbu, model.interfaceDbu));
      bits.push(calOn
        ? `cal ${db >= 0 ? '+' : ''}${db.toFixed(1)} dB (${parsed.inputLevelDbu.toFixed(1)} dBu capture → ${model.interfaceDbu.toFixed(1)} dBu interface)`
        : `${parsed.inputLevelDbu.toFixed(1)} dBu capture · cal off`);
    } else if (model.strip.amp.cal !== false) {
      bits.push('no declared input level — uncalibrated');
    }
    // NAM captures are trained at a fixed rate; a context running at another
    // rate shifts the model's frequency response, so say so instead of hiding it.
    const sr = looperAudio.getSampleRate?.();
    if (parsed.sampleRate && sr && Math.abs(sr - parsed.sampleRate) > 1) {
      bits.push(`⚠ trained at ${(parsed.sampleRate / 1000).toFixed(1)}k, running at ${(sr / 1000).toFixed(1)}k`);
    }
    return bits.join(' · ');
  }

  async function loadAmpFile(file) {
    try {
      const text = await file.text();
      let json; try { json = JSON.parse(text); } catch { setLoaderMsg('amp', 'not valid JSON', true); return; }
      const parsed = parseAmpModel(json);
      if (!parsed.ok) { setLoaderMsg('amp', parsed.reason, true); return; }
      setLoaderMsg('amp', `loading ${file.name}…`, false);
      // Rejects with a reportable reason (e.g. the WASM kernel didn't load).
      await looperAudio.setAmpModel(parsed);
      const id = `amp:${file.name}`;
      model.ampName = file.name; lsSet(AMPNAME_KEY, model.ampName); lsSet(AMPCUR_KEY, id);
      if (loopStore.isAvailable()) loopStore.putMisc({ id, name: file.name, model: parsed }).catch(() => {});
      libAdd(AMPLIB_KEY, id, file.name); renderAmpLib();
      ampLoadedModel = parsed; ampLoadedName = file.name;
      setLoaderMsg('amp', ampSummary(file.name, parsed), false);
      applyAmpTone(id, parsed);
    } catch (e) { setLoaderMsg('amp', `load failed — ${e?.message || e}`, true); }
  }
  // keepTone: skip the per-amp tone restore/defaulting — used by the tone
  // preset apply, which is about to install its own amp/eq/cab state.
  async function selectAmp(id, { keepTone = false } = {}) {
    if (!id) {
      looperAudio.clearAmp();
      model.ampName = ''; lsSet(AMPNAME_KEY, ''); lsSet(AMPCUR_KEY, ''); renderAmpLib();
      ampLoadedModel = null; ampLoadedName = '';
      setLoaderMsg('amp', '', false);
      return;
    }
    if (!loopStore.isAvailable()) return;
    try {
      const rec = await loopStore.getMisc(id);
      if (!rec || !rec.model) { setLoaderMsg('amp', 'missing — removed', true); removeAmp(id); return; }
      await looperAudio.setAmpModel(rec.model);
      model.ampName = rec.name || ''; lsSet(AMPNAME_KEY, model.ampName); lsSet(AMPCUR_KEY, id); renderAmpLib();
      ampLoadedModel = rec.model; ampLoadedName = model.ampName;
      setLoaderMsg('amp', ampSummary(model.ampName, rec.model), false);
      if (!keepTone) applyAmpTone(id, rec.model);
    } catch (e) { setLoaderMsg('amp', `load failed — ${e?.message || e}`, true); }
  }
  function removeAmp(id) {
    if (!id) return;
    const wasCur = (lsGet(AMPCUR_KEY, '') || '') === id;
    libRemove(AMPLIB_KEY, id);
    if (loopStore.isAvailable()) loopStore.deleteMisc(id).catch(() => {});
    // Drop the amp's remembered tone with it.
    const tones = lsGetObj(AMPTONE_KEY);
    if (tones[id]) { delete tones[id]; try { localStorage.setItem(AMPTONE_KEY, JSON.stringify(tones)); } catch {} }
    if (wasCur) {
      looperAudio.clearAmp(); model.ampName = ''; lsSet(AMPNAME_KEY, ''); lsSet(AMPCUR_KEY, '');
      ampLoadedModel = null; ampLoadedName = '';
      setLoaderMsg('amp', '', false);
    }
    renderAmpLib();
  }

  // Fold a legacy single-record (old builds) into the library exactly once.
  async function migrateLegacy(legacyId, libKey, curKey, nameKey, prefix, dataKey, fallbackName) {
    if (lsGetJSON(libKey).length) return;
    const legacy = await loopStore.getMisc(legacyId);
    if (!legacy || !legacy[dataKey]) return;
    const name = legacy.name || fallbackName;
    const id = `${prefix}:${name}`;
    await loopStore.putMisc({ id, name, [dataKey]: legacy[dataKey] });
    libAdd(libKey, id, name);
    lsSet(curKey, id); lsSet(nameKey, name);
    loopStore.deleteMisc(legacyId).catch(() => {});
  }
  // Restore the currently-selected amp / cab on reload (applies to the strip
  // whenever capture opens). Both migrate any legacy single record first.
  async function restoreAmp() {
    if (!loopStore.isAvailable()) return;
    try {
      await migrateLegacy(AMP_MODEL_ID, AMPLIB_KEY, AMPCUR_KEY, AMPNAME_KEY, 'amp', 'model', 'amp');
      const cur = lsGet(AMPCUR_KEY, '') || '';
      if (cur) {
        const rec = await loopStore.getMisc(cur);
        if (rec && rec.model) { looperAudio.setAmpModel(rec.model); model.ampName = rec.name || model.ampName; }
      }
      renderAmpLib();
    } catch (e) { console.warn('[qualia] amp restore failed:', e); }
  }
  async function restoreCabIR() {
    if (!loopStore.isAvailable()) return;
    try {
      await migrateLegacy(CAB_IR_ID, CABLIB_KEY, CABCUR_KEY, CABNAME_KEY, 'cab', 'bytes', 'cab IR');
      const cur = lsGet(CABCUR_KEY, '') || '';
      if (cur) {
        const rec = await loopStore.getMisc(cur);
        if (rec && rec.bytes) { await looperAudio.setCabIRBytes(rec.bytes); model.cabName = rec.name || model.cabName; }
      }
      renderCabLib();
    } catch (e) { console.warn('[qualia] cab IR restore failed:', e); }
  }
  function resetStrip() {
    const prev = model.strip;
    model.strip = loadDefaultStrip();
    // A sound reset shouldn't also discard the performer's drawer layout —
    // carry each stage's collapsed flag over from the old config.
    for (const [id, cfg] of Object.entries(model.strip)) {
      if (prev?.[id]?.collapsed) cfg.collapsed = true;
    }
    looperAudio.setStripConfig(model.strip);
    lsSet(STRIP_KEY, JSON.stringify(model.strip));
    rebuildStrip();
    refreshMini();
    setStatus('strip reset');
  }

  // ── The tone layer — amp + eq + cab as one coupled "tone" ─────────────────
  // The three tone-cluster stages travel together in practice: a full-rig
  // capture wants the cab (and usually the eq) bypassed because the chain is
  // baked into the model, an amp-only capture wants the cab IR on. Two
  // mechanisms carry that coupling:
  //   1. Per-amp memory (AMPTONE_KEY): every tone tweak is remembered under
  //      the currently-selected amp, so re-selecting a capture brings back
  //      exactly the eq/cab/knobs you last used with it. A capture selected
  //      for the FIRST time gets a default from its NAM `gear_type` metadata
  //      (full-rig → cab + eq bypassed; amp/pedal → cab engaged; files with
  //      no metadata change nothing) and then seeds its memory.
  //   2. Named tone presets (tone-presets.js): explicit save/recall of the
  //      whole trio — stage state + amp/cab library pointers — with rename,
  //      export and import in the tone zone's drawer.
  function lsGetObj(k) {
    try {
      const v = localStorage.getItem(k);
      const o = v ? JSON.parse(v) : {};
      return o && typeof o === 'object' && !Array.isArray(o) ? o : {};
    } catch { return {}; }
  }
  function toneSnapshot() {
    const strip = {};
    for (const s of TONE_STAGES) {
      const { collapsed, ...rest } = model.strip[s] || {};
      strip[s] = { ...rest };
    }
    return {
      strip,
      ampFile: { id: lsGet(AMPCUR_KEY, '') || '', name: model.ampName || '' },
      cabFile: { id: lsGet(CABCUR_KEY, '') || '', name: model.cabName || '' },
    };
  }
  function toneStagesEqual(t) {
    for (const s of TONE_STAGES) {
      const src = t?.strip?.[s];
      if (!src) continue;
      for (const [k, v] of Object.entries(src)) {
        if (k === 'collapsed') continue;
        if (model.strip[s]?.[k] !== v) return false;
      }
    }
    return true;
  }
  // Apply a tone slice's STAGE state (on/off + params; file pointers are the
  // caller's job). Mirrors resetStrip's bulk-apply path; skips the rebuild
  // when nothing differs so a no-op select doesn't thrash the panel DOM.
  function applyToneStages(t) {
    if (!t || !t.strip || toneStagesEqual(t)) return;
    for (const s of TONE_STAGES) {
      const src = t.strip[s];
      if (!src || typeof src !== 'object') continue;
      for (const [k, v] of Object.entries(src)) {
        if (k === 'collapsed') continue;
        if (typeof v === 'number' || typeof v === 'boolean') model.strip[s][k] = v;
      }
    }
    looperAudio.setStripConfig(model.strip);
    lsSet(STRIP_KEY, JSON.stringify(model.strip));
    rebuildStrip();
    refreshMini();
    syncAmpNorm();
    syncAmpCal();
  }
  // Re-select a cab pointer from a tone slice. A pointer missing from the
  // library leaves the current cab (the qualem policy for absent assets).
  function reselectCabFile(cf) {
    if (!cf || typeof cf !== 'object') return;
    const want = cf.id || '';
    const cur = lsGet(CABCUR_KEY, '') || '';
    if (want === cur) return;
    if (!want) { selectCab(''); return; }
    if (lsGetJSON(CABLIB_KEY).some((e) => e.id === want)) selectCab(want);
  }
  // Remember the current tone under the selected amp. Debounced like
  // persistStrip so knob drags don't rewrite the map per tick; the amp id is
  // captured at schedule time so a quick amp switch can't file the old tone
  // under the new amp.
  let _toneMemT = 0;
  function rememberAmpTone() {
    const cur = lsGet(AMPCUR_KEY, '') || '';
    if (!cur) return;
    clearTimeout(_toneMemT);
    _toneMemT = setTimeout(() => {
      const map = lsGetObj(AMPTONE_KEY);
      const t = toneSnapshot();
      delete t.ampFile;   // keyed by amp id — the pointer is the key
      map[cur] = t;
      try { localStorage.setItem(AMPTONE_KEY, JSON.stringify(map)); } catch {}
    }, 200);
  }
  // An amp was just selected: restore its remembered tone, or — first
  // selection — default the downstream stages from the capture's declared
  // gear type and seed the memory.
  function applyAmpTone(id, parsed) {
    const t = lsGetObj(AMPTONE_KEY)[id];
    if (t) {
      applyToneStages(t);
      reselectCabFile(t.cabFile);
      return;
    }
    const gt = parsed?.gearType || null;
    if (isFullRigGearType(gt)) {
      if (model.strip.cab.on) stripToggle('cab', false);
      if (model.strip.eq.on)  stripToggle('eq', false);
      setStatus(`full-rig capture (${gt}) — cab + eq bypassed`);
    } else if (gt) {
      if (!model.strip.cab.on) stripToggle('cab', true);
      setStatus(`amp capture (${gt}) — cab engaged`);
    }
    rememberAmpTone();
  }

  // ── Named tone presets — select + save in the tone subhead, drawer list ───
  let toneSelEl = null, toneDrawerEl = null, toneDrawerBtn = null, toneImportInput = null;
  async function applyTonePreset(entry) {
    if (!entry) return;
    // Amp first — with keepTone so its per-amp memory doesn't fight the
    // preset — then stages, then the cab pointer. The preset then becomes
    // the amp's remembered tone, so plain amp switches come back to it.
    const ampId = entry.ampFile?.id || '';
    const curAmp = lsGet(AMPCUR_KEY, '') || '';
    if (ampId && ampId !== curAmp && lsGetJSON(AMPLIB_KEY).some((e) => e.id === ampId)) {
      await selectAmp(ampId, { keepTone: true });
    }
    applyToneStages(entry);
    reselectCabFile(entry.cabFile);
    rememberAmpTone();
    setStatus(`tone: ${entry.name}`);
  }
  function saveTonePreset(name) {
    const base = name
      || (model.ampName ? model.ampName.replace(/\.(nam|json|aidax)$/i, '') : 'tone');
    const entry = addTone(base, toneSnapshot());
    renderToneList();
    setStatus(`tone saved: ${entry.name}`);
    // Reveal the drawer so the fresh entry (and its rename field) is in view.
    if (toneDrawerEl && toneDrawerEl.style.display === 'none') toggleToneDrawer(true);
    return entry;
  }
  function toggleToneDrawer(on) {
    if (!toneDrawerEl || !toneDrawerBtn) return;
    const show = on != null ? !!on : toneDrawerEl.style.display === 'none';
    toneDrawerEl.style.display = show ? '' : 'none';
    toneDrawerBtn.textContent = show ? '▾' : '▸';
    if (show) renderToneList();
  }
  function toneSummaryLine(entry) {
    const bits = [];
    bits.push(entry.ampFile?.name ? entry.ampFile.name : 'no amp');
    bits.push(`eq ${entry.strip?.eq?.on ? 'on' : 'off'}`);
    bits.push(entry.strip?.cab?.on ? `cab ${entry.cabFile?.name || 'on'}` : 'cab off');
    return bits.join(' · ');
  }
  function renderToneSelect() {
    if (!toneSelEl) return;
    const list = loadTones();
    toneSelEl.innerHTML = '';
    const none = document.createElement('option');
    none.value = ''; none.textContent = list.length ? 'tone…' : 'no tones';
    toneSelEl.append(none);
    for (const e of list) {
      const o = document.createElement('option');
      o.value = e.id; o.textContent = e.name;
      toneSelEl.append(o);
    }
    toneSelEl.value = '';
  }
  function renderToneList() {
    renderToneSelect();
    if (!toneDrawerEl) return;
    toneDrawerEl.innerHTML = '';
    const list = loadTones();
    const mkBtn = (label, title, fn) => {
      const b = document.createElement('button');
      b.type = 'button'; b.className = 'ctrl-btn'; b.textContent = label; b.title = title;
      b.addEventListener('click', fn);
      return b;
    };
    if (!list.length) {
      const empty = document.createElement('div');
      empty.className = 'sp-pat-empty';
      empty.textContent = 'no tone presets — “+” saves the current amp / eq / cab as one';
      toneDrawerEl.append(empty);
    }
    for (const entry of list) {
      const row = document.createElement('div');
      row.className = 'sp-pat-row';
      const meta = document.createElement('div');
      meta.className = 'sp-pat-meta';
      const nameIn = document.createElement('input');
      nameIn.className = 'sp-pat-name';
      nameIn.value = entry.name;
      nameIn.title = 'Rename this tone preset';
      nameIn.addEventListener('change', () => {
        const name = nameIn.value.trim();
        if (name && name !== entry.name) { updateTone(entry.id, { name }); renderToneList(); }
        else nameIn.value = entry.name;
      });
      const by = document.createElement('div');
      by.className = 'sp-pat-by';
      by.textContent = toneSummaryLine(entry);
      meta.append(nameIn, by);
      const actions = document.createElement('div');
      actions.className = 'sp-pat-actions';
      actions.append(
        mkBtn('load', 'Apply this tone (amp + eq + cab)', () => { applyTonePreset(entry); }),
        mkBtn('⤓', 'Export this tone as a .tone.json file (settings + amp/IR pointers — the audio files themselves travel in a .qualem.zip)', () => downloadTone(entry)),
        mkBtn('✕', 'Delete this tone preset', () => {
          if (!confirm(`Delete tone "${entry.name}"?`)) return;
          removeTone(entry.id); renderToneList();
        }),
      );
      row.append(meta, actions);
      toneDrawerEl.append(row);
    }
    const foot = document.createElement('div');
    foot.className = 'sp-pat-toolbar';
    // The hidden file input rides the footer so the innerHTML wipe above
    // can't orphan it between renders.
    if (toneImportInput) foot.append(toneImportInput);
    foot.append(mkBtn('⤒ import', 'Import .tone.json preset files', () => toneImportInput?.click()));
    toneDrawerEl.append(foot);
  }
  // Build the tone-zone subhead controls + drawer once — the subhead survives
  // rebuildStrip() (only zone BODIES are wiped), so no re-acquisition dance.
  function buildToneUI() {
    const head = zoneSections.tone?.querySelector(':scope > .rig-subhead');
    if (!head || toneSelEl) return;
    toneSelEl = document.createElement('select');
    toneSelEl.id = 'rig-tone-preset';
    toneSelEl.className = 'rig-lib-select rig-tone-select';
    toneSelEl.title = 'Tone presets — amp + eq + cab recalled as one; manage them under ▸';
    toneSelEl.addEventListener('change', () => {
      const entry = getToneById(toneSelEl.value);
      // Reset to the placeholder after applying (the vox-preset idiom) so the
      // same tone can be re-applied after manual tweaks.
      toneSelEl.value = '';
      if (entry) applyTonePreset(entry);
    });
    const save = document.createElement('button');
    save.type = 'button'; save.id = 'rig-tone-save'; save.className = 'ctrl-btn'; save.textContent = '+';
    save.title = 'Save the current amp / eq / cab (on/off + settings + which capture/IR) as a tone preset';
    save.addEventListener('click', () => { saveTonePreset(); });
    toneDrawerBtn = document.createElement('button');
    toneDrawerBtn.type = 'button'; toneDrawerBtn.id = 'rig-tone-manage';
    toneDrawerBtn.className = 'ctrl-btn rig-collapse'; toneDrawerBtn.textContent = '▸';
    toneDrawerBtn.title = 'Tone presets — rename, export, import, delete';
    toneDrawerBtn.addEventListener('click', () => toggleToneDrawer());
    head.append(toneSelEl, save, toneDrawerBtn);
    toneImportInput = document.createElement('input');
    toneImportInput.type = 'file'; toneImportInput.accept = '.json,application/json';
    toneImportInput.multiple = true; toneImportInput.style.display = 'none';
    toneImportInput.addEventListener('change', async () => {
      const files = [...(toneImportInput.files || [])];
      toneImportInput.value = '';
      for (const f of files) {
        try { await importToneFile(f); }
        catch (e) { setStatus(`tone import failed: ${e?.message || e}`); }
      }
      if (files.length) { renderToneList(); setStatus('tone presets imported'); }
    });
    toneDrawerEl = document.createElement('div');
    toneDrawerEl.id = 'rig-tone-presets';
    toneDrawerEl.style.display = 'none';
    zoneSections.tone.insertBefore(toneDrawerEl, zoneBodies.tone);
    renderToneSelect();
  }

  // ── Mini mode — pedalboard toolbar ──────────────────────────────────────────
  // A condensed view of the rig: one LED (on/off) + one circular knob (the single
  // most useful param) per effect, a tap-to-expand strobe tuner, and compact
  // looper transport. Reads/writes the SAME model as the full strip via stripSet /
  // stripToggle / setRigLevel, so the two views stay in lockstep (syncStripCtl and
  // the refreshers below mirror every change into the mini knobs/LEDs). It's all
  // static DOM — knobs repaint only on change, never per frame — and it hides the
  // scopes/meters/waveforms, so mini is cheaper to run than the full panel.
  // Knob pedals: the stages whose LEVEL gets ridden mid-set — the drives and
  // the three space pedals in signal order (spring is the pre-amp tank, then
  // delay → reverb). Everything else with an on/off is a toggle-only pill on
  // the board (MINI_PILL_COLS) — performance needs its on/off, not its knobs.
  const MINI_PEDALS = [
    { stage: 'earth',  param: 'drive', label: 'earth'  },
    { stage: 'metal',  param: 'drive', label: 'metal'  },
    { stage: 'spring', param: 'mix',   label: 'spring' },
    { stage: 'delay',  param: 'mix',   label: 'delay'  },
    { stage: 'reverb', param: 'mix',   label: 'reverb' },
  ];
  // Toggle-only pill columns, slotted in after the named knob pedal: oct·solo·
  // amp·cab and the four boost pedals between the drives and the space pedals;
  // the tone/utility stages (eq·geq·peq, comp·hpf·gate) after reverb. Together
  // with the knob pedals that's every toggleable stage except the per-drive
  // gates, which are part of their drive.
  const MINI_PILL_COLS = [
    { after: 'metal',  stages: ['octave', 'boost', 'amp', 'cab'] },
    { after: 'metal',  stages: ['boostSat', 'boostMid', 'boostBloom', 'boostEp'] },
    { after: 'reverb', stages: ['eq', 'geq', 'peq'] },
    { after: 'reverb', stages: ['comp', 'hpf', 'gate'] },
  ];
  const MINI_PILL_TITLES = {
    gate: 'the strip noise gate', comp: 'the compressor', boost: 'the solo boost',
    octave: 'the octave pedal', eq: 'the 3-band tone eq', geq: 'the 7-band graphic eq',
    peq: 'the 8-band parametric eq', hpf: 'the post-cab high-pass',
  };
  const miniKnobs = new Map();   // `${stage}:${param}` -> { knob, valEl, min, max, fmt }
  const miniLeds  = new Map();   // stage ('master' | effect id) -> led element
  const miniPills = new Map();   // stage -> pill button (toggle-only stages)
  let miniTunerSq = null, miniTunerMount = null, miniPlayLed = null, _miniBuilt = false;
  let miniTunerNote = null;                       // note text inside the square
  let miniTunerStrobeCv = null, miniTunerStrobe2d = null;   // the square's strobe band
  let miniFreezeBtn = null, miniFreezePop = null;   // refreshFreezeBtn mirrors depth here

  function stripParamSpec(stage, param) {
    return STRIP_SCHEMA.find(s => s.id === stage)?.params?.find(p => p.id === param);
  }
  const clampN = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

  // One pedal: LED toggle · circular knob · label. get/set/toggle bridge the model.
  function buildMiniPedal({ stage, param, label, min, max, step, def, fmt, get, set, toggle }) {
    const pedal = document.createElement('div');
    pedal.className = 'rig-pedal'; pedal.dataset.stage = stage;

    const led = document.createElement('button');
    led.type = 'button'; led.className = 'rig-pedal-led';
    led.title = stage === 'master' ? 'Rig live / mute' : `Enable / bypass ${label}`;
    led.addEventListener('click', toggle);
    miniLeds.set(stage, led);

    const knob = document.createElement('div');
    knob.className = 'rig-pedal-knob'; knob.tabIndex = 0;
    knob.dataset.stage = stage; knob.dataset.param = param;
    knob.title = `${label} ${param} — drag / wheel to adjust, double-click to reset`;
    const ring = document.createElement('div'); ring.className = 'rig-pedal-ring';
    const ptr  = document.createElement('div'); ptr.className  = 'rig-pedal-ptr';
    const face = document.createElement('div'); face.className = 'rig-pedal-face';
    const valEl = document.createElement('span'); valEl.className = 'rig-pedal-val';
    face.append(valEl); knob.append(ring, ptr, face);

    const labEl = document.createElement('span'); labEl.className = 'rig-pedal-label'; labEl.textContent = label;
    pedal.append(led, knob, labEl);
    miniKnobs.set(stage + ':' + param, { knob, valEl, min, max, fmt });

    const apply = (v) => set(clampN(v, min, max));
    // Vertical drag — ~150px sweeps the full range.
    let dragging = false, startY = 0, startV = 0, pid = null;
    knob.addEventListener('pointerdown', (e) => {
      dragging = true; startY = e.clientY; startV = get(); pid = e.pointerId;
      try { knob.setPointerCapture(pid); } catch {}
      e.preventDefault();
    });
    knob.addEventListener('pointermove', (e) => {
      if (!dragging || e.pointerId !== pid) return;
      apply(startV + ((startY - e.clientY) / 150) * (max - min));
    });
    const endDrag = (e) => {
      if (!dragging || (pid != null && e.pointerId !== pid)) return;
      dragging = false; try { knob.releasePointerCapture(pid); } catch {} pid = null;
    };
    knob.addEventListener('pointerup', endDrag);
    knob.addEventListener('pointercancel', endDrag);
    // Wheel — one step per notch.
    knob.addEventListener('wheel', (e) => { e.preventDefault(); apply(get() + (e.deltaY < 0 ? step : -step)); }, { passive: false });
    knob.addEventListener('dblclick', (e) => { e.preventDefault(); if (def != null) apply(def); });
    knob.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowUp' || e.key === 'ArrowRight') { apply(get() + step); e.preventDefault(); }
      else if (e.key === 'ArrowDown' || e.key === 'ArrowLeft') { apply(get() - step); e.preventDefault(); }
    });
    return pedal;
  }

  function buildMiniUI() {
    if (!miniEl || _miniBuilt) return;
    _miniBuilt = true;
    const row = document.createElement('div'); row.className = 'rig-mini-row';

    // Tuner square — tap-to-expand strobe (the strobe node is relocated here).
    // The square itself is a one-note tuner while the tuner runs: the primary
    // note on top and a miniature strobe band below it (same drift convention
    // as the big display — right = sharp, left = flat, frozen = in tune).
    const tune = document.createElement('div'); tune.className = 'rig-mini-tune';
    miniTunerSq = document.createElement('button');
    miniTunerSq.type = 'button'; miniTunerSq.className = 'rig-mini-tune-sq';
    miniTunerSq.title = 'Strobe tuner — tap to expand for a quick check';
    miniTunerSq.addEventListener('click', () => toggleTuner());
    miniTunerNote = document.createElement('span');
    miniTunerNote.className = 'rig-mini-tune-note'; miniTunerNote.textContent = '♪';
    miniTunerStrobeCv = document.createElement('canvas');
    miniTunerStrobeCv.className = 'rig-mini-tune-strobe';
    miniTunerSq.append(miniTunerNote, miniTunerStrobeCv);
    const tuneCap = document.createElement('span'); tuneCap.className = 'rig-pedal-label'; tuneCap.textContent = 'tune';
    tune.append(miniTunerSq, tuneCap);

    // One pedal per knob effect (param ranges come from STRIP_SCHEMA), with
    // the toggle-only pill columns slotted in at their chain position.
    const effects = document.createElement('div'); effects.className = 'rig-mini-group';
    const mkPillCol = (stages) => {
      const col = document.createElement('div'); col.className = 'rig-pedal-pillcol';
      for (const id of stages) {
        const st = STRIP_SCHEMA.find(s => s.id === id);
        const b = document.createElement('button');
        b.type = 'button'; b.className = 'ctrl-btn rig-mini-pill';
        b.textContent = st?.chip || st?.name || id;   // boost reads as 'solo' on the board
        b.title = `Enable / bypass ${MINI_PILL_TITLES[id] || st?.name || id}`;
        b.addEventListener('click', () => stripToggle(id, !model.strip[id].on));
        miniPills.set(id, b);
        col.append(b);
      }
      return col;
    };
    for (const p of MINI_PEDALS) {
      const spec = stripParamSpec(p.stage, p.param) || { min: 0, max: 1, step: 0.01 };
      effects.append(buildMiniPedal({
        stage: p.stage, param: p.param, label: p.label,
        min: spec.min, max: spec.max, step: spec.step,
        def: STRIP_DEFAULTS[p.stage]?.[p.param],
        fmt: spec.fmt || (v => (+v).toFixed(2)),
        get: () => model.strip[p.stage]?.[p.param] ?? 0,
        set: (v) => stripSet(p.stage, p.param, v),
        toggle: () => stripToggle(p.stage, !model.strip[p.stage].on),
      }));
      for (const c of MINI_PILL_COLS) if (c.after === p.stage) effects.append(mkPillCol(c.stages));
    }

    // Compact looper transport — record · grab · play · stop as a 2×2 grid,
    // with the playing/recording LED beside its caption (narrower board).
    const tr = document.createElement('div'); tr.className = 'rig-mini-transport';
    const trRow = document.createElement('div'); trRow.className = 'rig-mini-tr-row rig-mini-tr-grid';
    const mkBtn = (txt, title, fn) => { const b = document.createElement('button'); b.type = 'button'; b.className = 'ctrl-btn'; b.textContent = txt; b.title = title; b.addEventListener('click', fn); return b; };
    miniPlayLed = document.createElement('span'); miniPlayLed.className = 'rig-mini-play-led';
    trRow.append(
      mkBtn('●', 'Record (a fresh track by default — see the rec → new prop)', () => { recording ? stopRecording() : startRecording(); }),
      mkBtn('⧉', 'Grab the last N cycles you just played into the armed track (retro-loop). Needs the live buffer on.', () => { doRetroGrab(); }),
      mkBtn('▶', 'Play loop', () => { playAll(); }),
      mkBtn('■', 'Stop', () => { stop(); }),
    );
    const trCap = document.createElement('span'); trCap.className = 'rig-mini-cap rig-mini-cap-led';
    trCap.append(miniPlayLed, document.createTextNode('loop'));
    tr.append(trRow, trCap);

    // Freeze stack — the same four pad actions as the full panel's frz button
    // + its ▾ row, through the same handlers, so the depth badge and
    // pop-disable mirror every input path (button, `;'\⌫` keys, MIDI, tether).
    const fz = document.createElement('div'); fz.className = 'rig-mini-transport';
    const fzRow = document.createElement('div'); fzRow.className = 'rig-mini-tr-row rig-mini-tr-grid';   // 2×2
    miniFreezeBtn = mkBtn('frz', 'Freeze (;) — grab the last moment of the processed signal as an endless pad, LAYERING a new pad each tap (Frippertronics stack)', () => { freezePush(); });
    miniFreezePop = mkBtn('pop', "Pop (') — remove the top layer with a release fade; the remaining layers swell to hold the loudness", () => { freezePop(); });
    fzRow.append(
      miniFreezeBtn,
      miniFreezePop,
      mkBtn('↻', 'Re-freeze (\\) — replace the TOP layer with a fresh grab (short crossover), without adding a layer', () => { freezeRegrab(); }),
      mkBtn('✕', 'Clear (⌫) — release the whole stack (each layer fades over the release time)', () => { freezeClear(); }),
    );
    const fzCap = document.createElement('span'); fzCap.className = 'rig-mini-cap'; fzCap.textContent = 'freeze';
    fz.append(fzRow, fzCap);

    // Master pedal — rig level + mute LED (lit = live). Lives INSIDE the
    // effects group, after reverb, so a narrow panel wraps all the knobs as
    // one flowing block instead of stranding the master on its own row.
    effects.append(buildMiniPedal({
      stage: 'master', param: 'level', label: 'rig',
      min: 0, max: RIG_LEVEL_MAX, step: 0.05, def: 1, fmt: v => (+v).toFixed(2),
      get: () => model.rigLevel, set: (v) => setRigLevel(v),
      toggle: () => setRigMuted(!model.rigMuted),
    }));

    // Signal block — the full view's IN/OUT scopes in miniature, stacked,
    // with the input dB readout under them, so the board still shows what's
    // coming in and what's leaving the rig (and flags a clip in pink).
    miniSig = document.createElement('div'); miniSig.className = 'rig-mini-sig';
    miniSig.title = 'Signal — IN: the raw rig input (pre-fader) · OUT: everything leaving the rig (strip + loops, post master). Readout = input peak; pink = clipping. Double-click for the full rig view.';
    const sigScopes = document.createElement('div'); sigScopes.className = 'rig-mini-sig-scopes';
    const mkScope = (tag, cls) => {
      const w = document.createElement('div'); w.className = 'rig-mini-scope-wrap';
      const cv = document.createElement('canvas'); cv.className = 'rig-mini-scope' + (cls ? ' ' + cls : '');
      const t = document.createElement('span'); t.className = 'rig-mini-scope-tag'; t.textContent = tag;
      w.append(cv, t); sigScopes.append(w);
      return cv;
    };
    miniScopeIn  = mkScope('in');
    miniScopeOut = mkScope('out', 'rig-mini-scope-out');
    const sigCap = document.createElement('span'); sigCap.className = 'rig-mini-cap rig-mini-sig-cap';
    const sigLab = document.createElement('span'); sigLab.textContent = 'signal';
    miniSigStat = document.createElement('span'); miniSigStat.className = 'rig-mini-sig-stat';
    sigCap.append(sigLab, miniSigStat);
    miniSig.append(sigScopes, sigCap);
    miniSig.addEventListener('dblclick', () => { applyMiniMode(false); expandSignalSection(); });
    if (typeof ResizeObserver !== 'undefined') {
      new ResizeObserver(() => { sizeCanvas(miniScopeIn); sizeCanvas(miniScopeOut); }).observe(sigScopes);
    }

    // Order: signal · tuner · effects+master · freeze · looper — the two
    // "what am I hearing" readouts lead the board at its left edge, then the
    // knob block, then the stacked freeze + loop grids.
    row.append(miniSig, tune, effects, fz, tr);   // no group separators — the gaps read as groups

    miniTunerMount = document.createElement('div'); miniTunerMount.id = 'rig-mini-tuner-mount';
    miniEl.append(row, miniTunerMount);
  }

  // Mirror a model value onto its mini knob (ring fill + pointer + readout).
  function syncMiniKnob(stage, param, v) {
    const k = miniKnobs.get(stage + ':' + param);
    if (!k) return;
    const frac = k.max > k.min ? clampN((v - k.min) / (k.max - k.min), 0, 1) : 0;
    k.knob.style.setProperty('--p', frac.toFixed(4));
    k.valEl.textContent = k.fmt(v);
  }
  function syncMiniLed(stage, on) {
    const led = miniLeds.get(stage);
    if (led) {
      led.classList.toggle('on', !!on);
      led.parentElement?.classList.toggle('off', !on);
    }
    // Toggle-only stages have a pill instead of an LED — same sync path, so
    // every caller (stripToggle, refreshMini, reset) covers both kinds.
    miniPills.get(stage)?.classList.toggle('active', !!on);
  }
  // Repaint every mini control from the model (after build / reset / mode-enter).
  function refreshMini() {
    if (!_miniBuilt) return;
    syncMiniKnob('master', 'level', model.rigLevel);
    syncMiniLed('master', !model.rigMuted);
    for (const p of MINI_PEDALS) {
      syncMiniKnob(p.stage, p.param, model.strip[p.stage]?.[p.param] ?? 0);
      syncMiniLed(p.stage, !!model.strip[p.stage]?.on);
    }
    for (const c of MINI_PILL_COLS) {
      for (const id of c.stages) syncMiniLed(id, !!model.strip[id]?.on);
    }
    refreshMiniTransport();
    refreshMiniTuner();
    refreshFreezeBtn();
  }
  function refreshMiniTransport() {
    if (!miniPlayLed) return;
    const arming = isArming();
    miniPlayLed.classList.toggle('recording', recording || arming);
    miniPlayLed.classList.toggle('playing', !recording && !arming && looperAudio.anyPlaying());
  }
  function refreshMiniTuner() {
    if (!miniTunerSq) return;
    miniTunerSq.classList.toggle('active', !!model.tunerOn);
    const inTune = model.tunerOn && _strobe.inTune;
    const near   = model.tunerOn && _strobe.near && !_strobe.inTune;
    miniTunerSq.classList.toggle('intune', inTune);
    miniTunerSq.classList.toggle('near', near);
    const showNote = model.tunerOn && _strobe.voiced && _miniNote;
    if (miniTunerNote) miniTunerNote.textContent = showNote ? _miniNote : '♪';
    // Idle square — park the strobe band dark (the draw loop may already be
    // stopped, so a stale last frame would otherwise stick around).
    if (!showNote) {
      _miniPhase = null;
      if (miniTunerStrobe2d && miniTunerStrobeCv) {
        miniTunerStrobe2d.clearRect(0, 0, miniTunerStrobeCv.width, miniTunerStrobeCv.height);
      }
    }
  }

  // The square's strobe band — fed the PRIMARY note's demod phase each frame
  // by drawStrobeMono/drawStrobePoly (null = unvoiced), so it agrees with the
  // big display by construction: stripes drift right when sharp, left when
  // flat, freeze when in tune. Runs on the same rAF as the big strobe.
  function drawMiniStrobe() {
    const cv = miniTunerStrobeCv;
    if (!cv || !model.mini) return;
    if (!miniTunerStrobe2d) miniTunerStrobe2d = cv.getContext('2d');
    const g = miniTunerStrobe2d; if (!g) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const wantW = Math.max(1, Math.round((cv.clientWidth || 32) * dpr));
    const wantH = Math.max(1, Math.round((cv.clientHeight || 7) * dpr));
    if (cv.width !== wantW || cv.height !== wantH) { cv.width = wantW; cv.height = wantH; }
    const W = cv.width, H = cv.height;
    g.clearRect(0, 0, W, H);
    if (_miniPhase == null) return;                 // unvoiced — band stays dark
    const col = _strobe.inTune ? [52, 211, 153] : _strobe.near ? [251, 191, 36] : [167, 139, 250];
    const period = Math.max(6 * dpr, H * 1.6);
    const off = ((_miniPhase / (2 * Math.PI)) % 1 + 1) % 1 * period;
    g.fillStyle = `rgba(${col[0]},${col[1]},${col[2]},0.9)`;
    for (let x = -period + off; x < W; x += period) g.fillRect(x, 0, period * 0.5, H);
  }

  // Draw the mini board's signal block — the same painters as the full
  // scopes, into the small canvases. Contexts are fetched lazily (the board
  // is built on first entry to mini).
  function drawMiniSignal() {
    if (!miniScopeIn) return;
    if (!miniScopeIn2d)  miniScopeIn2d  = miniScopeIn.getContext('2d');
    if (!miniScopeOut2d) miniScopeOut2d = miniScopeOut.getContext('2d');
    drawScope(miniScopeIn, miniScopeIn2d);
    drawScopeOut(miniScopeOut, miniScopeOut2d);
  }

  // Run the scope rAF whenever the panel is open: full mode draws its scopes,
  // mini mode its small signal block (two tiny canvases — still cheap).
  function syncScopeLoop() {
    const open = panel && panel.style.display !== 'none';
    if (open) startScope(); else stopScope();
  }

  // Enter/leave mini mode: swap which view is visible, relocate the strobe tuner
  // so it can show in either mode, restore that mode's own window geometry,
  // persist. `initial` = the restore on open(), where there's no outgoing mode
  // whose position needs recording.
  function applyMiniMode(on, { initial = false } = {}) {
    const next = !!on;
    // Record where the mode we're leaving was sitting before anything moves.
    if (!initial && next !== model.mini && panel && panel.style.display !== 'none' && moved[posId()]) {
      savePanelPos(posId(), panel);
    }
    model.mini = next;
    lsSet(MINI_KEY, model.mini ? '1' : '0');
    if (panel) panel.classList.toggle('mini', model.mini);
    // Subtle indicator: the glyph stays put; the cyan `active` highlight marks the
    // FULL rig view, so mini is the quiet/unhighlighted state (no word swap).
    if (btnMini) {
      btnMini.classList.toggle('active', !model.mini);
      btnMini.setAttribute('aria-pressed', model.mini ? 'false' : 'true');
      btnMini.title = model.mini ? 'Pedalboard (mini) view — click for the full rig (⇧G)' : 'Full rig view — click to condense to the pedalboard (⇧G)';
    }
    if (model.mini) {
      buildMiniUI();
      if (miniEl) miniEl.style.display = '';
      if (miniScopeIn) { sizeCanvas(miniScopeIn); sizeCanvas(miniScopeOut); }
      // Relocate the strobe tuner into the mini mount so a tap-expand shows here.
      if (tunerEl && miniTunerMount && tunerEl.parentElement !== miniTunerMount) miniTunerMount.append(tunerEl);
      if (temperEl) temperEl.style.display = 'none';   // temperament editor is full-mode only
      refreshMini();
    } else {
      if (miniEl) miniEl.style.display = 'none';
      // Restore the tuner to the signal subpanel (its home, just before temper).
      if (tunerEl && rigSignalEl && tunerEl.parentElement !== rigSignalEl) {
        if (temperEl && temperEl.parentElement === rigSignalEl) rigSignalEl.insertBefore(tunerEl, temperEl);
        else rigSignalEl.append(tunerEl);
      }
      if (temperEl) temperEl.style.display = model.tunerOn ? '' : 'none';
    }
    // Position/size AFTER the view swap so a fresh mini snap measures the
    // pedalboard, not the full station.
    if (panel && panel.style.display !== 'none') applyModeGeometry();
    syncScopeLoop();
    reposition();
    // Re-fit the full station to its sections — unless a remembered manual
    // height came back with the geometry, which the performer chose on purpose.
    if (!model.mini && !panel?.style.height) autosizeRig(null);
  }
  function toggleMini() { applyMiniMode(!model.mini); }

  // Mini treats a dragged/restored height as a cap, not a size (see the
  // #looper-panel.mini CSS): mirror the inline height into --rig-mini-h, which
  // feeds max-height, so shrinking crops the board and a tall saved height
  // can't add dead space. Watches the style attribute, so every writer —
  // the resize handles, restorePanelPos, applyModeGeometry — is covered.
  function syncMiniHeightCap() {
    if (!panel) return;
    const h = model.mini ? panel.style.height : '';
    if (panel.style.getPropertyValue('--rig-mini-h') === h) return;
    if (h) panel.style.setProperty('--rig-mini-h', h);
    else panel.style.removeProperty('--rig-mini-h');
  }
  if (panel && typeof MutationObserver !== 'undefined') {
    new MutationObserver(syncMiniHeightCap).observe(panel, { attributes: true, attributeFilter: ['style', 'class'] });
  }

  // Ghost — the rig's chrome-free layer (see the ◌ header button). Purely a
  // class swap: the CSS clears every scrap of panel chrome, in mini and full
  // alike. Independent of mini, so each view keeps its own geometry while
  // ghost rides on top of whichever is showing.
  function applyGhost(on) {
    model.ghost = !!on;
    lsSet(GHOST_KEY, model.ghost ? '1' : '0');
    if (panel) panel.classList.toggle('ghost', model.ghost);
    if (btnGhost) {
      btnGhost.classList.toggle('active', model.ghost);
      btnGhost.setAttribute('aria-pressed', model.ghost ? 'true' : 'false');
      btnGhost.title = model.ghost
        ? 'Ghosted — click to bring the panel chrome back'
        : 'Ghost the panel — drop the chrome so the rig floats clear over the visuals';
    }
  }
  function toggleGhost() { applyGhost(!model.ghost); }

  // ── bundle asset I/O (for the .qualem.zip exporter) ────────────────────────
  // Gather the heavy local assets needed to recreate this rig elsewhere: the
  // recorded loops (raw PCM channels), the saved cab IRs, and the saved amp
  // captures. Pointers (ids) match what getConfig() records, so the importer can
  // re-link the active cab/amp after install.
  async function collectAssets() {
    const out = { loops: [], cabs: [], amps: [] };
    if (!loopStore.isAvailable()) return out;
    try {
      const recs = await loopStore.getAllTracks();
      for (const r of recs) {
        const channels = Array.isArray(r.pcm) ? r.pcm : [r.pcm];
        out.loops.push({
          id: r.id, name: `track-${(r.order ?? out.loops.length) + 1}`,
          sampleRate: r.sampleRate || 48000,
          channels,
          meta: {
            order: r.order, regionFrames: r.regionFrames, contentFrames: r.contentFrames, loopStartBase: r.loopStartBase,
            naturalSeconds: r.naturalSeconds, recordedCycles: r.recordedCycles, anchorCycle: r.anchorCycle ?? null,
            grid: r.grid, length: r.length, fitMode: r.fitMode, volume: r.volume, pan: r.pan ?? 0, muted: r.muted, preservePitch: r.preservePitch,
            code: r.code || null, codeSig: r.codeSig || null,
          },
        });
      }
    } catch (e) { console.warn('[qualia] collect loops failed:', e); }
    try {
      for (const e of lsGetJSON(CABLIB_KEY)) {
        const rec = await loopStore.getMisc(e.id);
        if (rec && rec.bytes) out.cabs.push({ id: e.id, name: e.name || rec.name || 'cab', bytes: rec.bytes });
      }
      for (const e of lsGetJSON(AMPLIB_KEY)) {
        const rec = await loopStore.getMisc(e.id);
        if (rec && rec.model) out.amps.push({ id: e.id, name: e.name || rec.name || 'amp', model: rec.model });
      }
    } catch (e) { console.warn('[qualia] collect cab/amp failed:', e); }
    return out;
  }
  // Install assets pulled from a bundle into IndexedDB + the library indexes,
  // then rebuild the loop tracks. The active cab/amp is selected afterwards by
  // setConfig (via cabFile/ampFile pointers).
  async function installAssets(assets, { replaceLoops = true } = {}) {
    if (!assets || !loopStore.isAvailable()) return;
    try {
      for (const c of (assets.cabs || [])) {
        if (!c?.id || !c.bytes) continue;
        await loopStore.putMisc({ id: c.id, name: c.name, bytes: c.bytes });
        libAdd(CABLIB_KEY, c.id, c.name);
      }
      for (const a of (assets.amps || [])) {
        if (!a?.id || !a.model) continue;
        await loopStore.putMisc({ id: a.id, name: a.name, model: a.model });
        libAdd(AMPLIB_KEY, a.id, a.name);
      }
      renderCabLib(); renderAmpLib();
    } catch (e) { console.warn('[qualia] install cab/amp failed:', e); }
    try {
      if (assets.loops && assets.loops.length) {
        if (replaceLoops) await loopStore.clearAll();
        for (const l of assets.loops) {
          const m = l.meta || {};
          await loopStore.putTrack({
            id: l.id, order: m.order,
            pcm: l.channels, sampleRate: l.sampleRate || 48000,
            regionFrames: m.regionFrames, contentFrames: m.contentFrames, loopStartBase: m.loopStartBase,
            naturalSeconds: m.naturalSeconds, recordedCycles: m.recordedCycles, anchorCycle: m.anchorCycle ?? null,
            grid: m.grid, length: m.length, fitMode: m.fitMode, volume: m.volume, pan: m.pan ?? 0, muted: m.muted, preservePitch: m.preservePitch,
            code: m.code || null, codeSig: m.codeSig || null,
          });
        }
        await reloadTracks();
      }
    } catch (e) { console.warn('[qualia] install loops failed:', e); }
  }
  // Force-rebuild the loop tracks from IndexedDB (drops the in-memory set first).
  async function reloadTracks() {
    looperAudio.stopAll?.();
    model.tracks = [];
    await restoreFromStore({ force: true });
    if (!model.tracks.length) { const t = makeTrack(); model.tracks.push(t); model.armedTrackId = t.id; renderTracks(); }
  }
  function rebuildStrip() {
    if (!zoneBodies.drive) return;
    for (const body of Object.values(zoneBodies)) body.innerHTML = '';
    // Only the built stages — the static input-mode box stays.
    stripUtilBody?.querySelectorAll('.rig-stage[data-stage]').forEach(n => n.remove());
    cabSelEl = null; ampSelEl = null;
    buildStripUI();
  }
  function refreshStripBtn() { if (btnStrip) btnStrip.classList.toggle('active', !!model.stripOpen); }
  function applyStripOpen() {
    if (stripHeadSection) stripHeadSection.style.display = model.stripOpen ? '' : 'none';
    for (const sec of Object.values(zoneSections)) if (sec) sec.style.display = model.stripOpen ? '' : 'none';
    applyStripFold();
  }
  function toggleStrip(on) {
    model.stripOpen = on == null ? !model.stripOpen : !!on;
    lsSet(STRIPOPEN_KEY, model.stripOpen ? '1' : '0');
    if (model.stripOpen) buildStripUI();
    applyStripOpen();
    refreshStripBtn();
    refreshLatencyLoop();
    autosizeRig(model.stripOpen ? (model.stripFolded ? stripHeadSection : zoneSections.drive) : null);
  }

  // ── loop section toggle (signal header button) ──────────────────────────────
  function refreshLoopBtn() { if (btnLoop) btnLoop.classList.toggle('active', !!model.loopOpen); }
  function toggleLoop(on) {
    model.loopOpen = on == null ? !model.loopOpen : !!on;
    lsSet(LOOPOPEN_KEY, model.loopOpen ? '1' : '0');
    if (rigLoopSection) rigLoopSection.style.display = model.loopOpen ? '' : 'none';
    refreshLoopBtn();
    autosizeRig(model.loopOpen ? rigLoopSection : null);
  }

  // ── collapsible looper ─────────────────────────────────────────────────────
  // Hide the props + tracks (keeping the transport bar), so the rig can run as
  // a live amp/fx rig without the looper taking room; autosizeRig re-fits the
  // window either way.
  function applyLoopCollapse() {
    // Shared .collapsed mechanism (CSS hides props + tracks, keeps the
    // transport subhead, and drops the section's flex-grow).
    applySectionCollapse(rigLoopSection, btnLoopCollapse, !!model.loopCollapsed);
  }
  function toggleLoopCollapse() {
    model.loopCollapsed = !model.loopCollapsed;
    lsSet(LOOPCOLLAPSE_KEY, model.loopCollapsed ? '1' : '0');
    applyLoopCollapse();
    autosizeRig(model.loopCollapsed ? null : rigLoopSection);
  }

  // ── virtual strobe tuner ───────────────────────────────────────────────────
  // A Peterson-StroboStomp-style strobe: instead of a needle, a row of striped
  // bands that DRIFT when the note is off (right = sharp, left = flat) and FREEZE
  // when it's in tune. The note name + cents readout stays for a coarse glance.
  //
  // The strobe is driven by PHASE, not by the pitch estimate: each frame we
  // demodulate the input against a reference oscillator running at the target
  // note's exact frequency (I/Q heterodyne, incrementally rotated — allocation-
  // free). The reference is anchored to the audio clock (ctx.currentTime), so a
  // perfectly-tuned note holds a constant phase (frozen bands) while a δ-Hz error
  // rotates the phase at exactly δ cycles/sec — sub-cent precise and cheap.
  // Pitch *detection* (autocorrelation, throttled) only picks WHICH note to lock
  // the strobe to. Three octave-stacked bands give coarse→fine sensitivity.
  const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
  // Detection range presets (mono mode). Bounding the autocorrelation search to
  // the instrument in your hands is the single biggest win for HIGH notes: an
  // unbounded search down to 22 Hz lets a sympathetically-ringing low string (or
  // a sub-harmonic of the note you actually plucked) win the correlation peak,
  // so a thin plain string like the pedal steel's 1st/3rd never gets a look in.
  // A tight range also lets the detector skip the ×2 decimation the wide search
  // needs, which is what buys real resolution up top — see detectorGeometry().
  // Each range carries ~a semitone of slack past its nominal end notes so a
  // badly-out string still lands.
  const TUNER_RANGES = {
    steel: { label: 'steel', lo: 98,  hi: 940 },   // G#2 … A5 — the pedal-steel window
    gtr:   { label: 'gtr',   lo: 78,  hi: 1400 },  // E2 … E6 — guitar (capo/harmonics headroom)
    bass:  { label: 'bass',  lo: 29,  hi: 420 },   // B0 … G#4
    wide:  { label: 'wide',  lo: 22,  hi: 1200 },  // anything (pre-range behaviour)
  };
  const TUNER_INTERVAL_MS = 140;  // note-detection cadence (strobe itself runs every frame)
  // Hold the last detected note this long after detection drops out. A plucked
  // string falls under the clarity bar long before it stops being tunable, and
  // the strobe reads pitch from PHASE (it never needed the detector) — without
  // the hold the readout flickers back to "play a note" mid-decay.
  const TUNER_HOLD_MS = 1200;
  const TUNER_RMS_FLOOR = 0.004;  // ≈ −48 dBFS: below this it's room noise, not a note
  const TUNER_CLARITY = 0.5;      // min NSDF peak to call a period (level-independent)
  // Weight of each fresh sample in the cents READOUT smoothing (per TUNER_INTERVAL_MS
  // tick), shared by mono + poly so they read identically. Lower = calmer / slower
  // to settle. The strobe stripes ignore this — they always animate per frame.
  const TUNER_READOUT_EMA = 0.25;
  const STROBE_BANDS = 3;      // octave-stacked sensitivity rows (×1, ×2, ×4)
  let tunerNoteEl = null, tunerHzEl = null, tunerTgtEl = null, tunerCentsEl = null;
  let tunerModeBtns = null, tunerChordCtl = null, tunerStringCtl = null, tunerReadoutEl = null;
  let tunerRangeCtl = null;
  let strobeCanvas = null, strobe2d = null;
  let tunerBuf = null, tunerDec = null, _tunerLastMs = 0;
  let _tunerNoteKey = '', _tunerErrSmooth = 0, _tunerGoodMs = 0;
  // Shared strobe state written by updateTuner (throttled) + read by drawStrobe
  // (per-frame). In poly modes this also carries the mini-tuner aggregate.
  const _strobe = { fRef: 0, voiced: false, inTune: false, near: false, msg: 'play a note' };
  const _strobeMags = new Float32Array(STROBE_BANDS);
  const _strobePhs  = new Float32Array(STROBE_BANDS);

  // ── polytuner (chord / strings modes) ──────────────────────────────────────
  // The strobe is already a bank of clock-anchored I/Q demodulators (mono runs 3
  // octave bands off ONE detected note). Polyphony needs no polyphonic pitch
  // detection — just run one demodulator per DECLARED target and stack them as
  // lanes: each lane freezes when its note is in tune, drifts when sharp/flat,
  // and fades when its note isn't sounding. Custom temperament falls straight
  // out — every target frequency already folds in temperOffset(). Per-lane cents
  // come from the strobe DRIFT RATE (phase advances at 2π·(fIn−fRef)), so no
  // extra pitch detection is needed even for the readout.
  const CHORD_QUALITIES = {
    maj:  { label: 'maj',   iv: [0, 4, 7] },
    min:  { label: 'min',   iv: [0, 3, 7] },
    pow:  { label: '5',     iv: [0, 7] },
    sus4: { label: 'sus4',  iv: [0, 5, 7] },
    maj7: { label: 'maj7',  iv: [0, 4, 7, 11] },
    min7: { label: 'min7',  iv: [0, 3, 7, 10] },
    dom7: { label: '7',     iv: [0, 4, 7, 10] },
    add9: { label: 'add9',  iv: [0, 4, 7, 14] },
  };
  // Common string sets (MIDI notes). Lanes draw bottom-up (the first entry
  // lands at the BOTTOM of the chart), so presets run low→high and low notes
  // sit low, like pitch. Steel E9 instead runs strings 10→1 — E9 isn't
  // pitch-monotonic, so the chart keeps PHYSICAL string order with string 1
  // on top, exactly like a steel chart; it's the pedal-steel home neck.
  // `key: true` sets follow the key picker (whole set down N semitones — Eb, D,
  // C#…); `drop: true` sets also offer drop tuning (lowest string −2, applied
  // after the key shift: drop D in E std, drop C# in Eb). Steel E9 is a fixed
  // copedent, so it ignores both.
  const STRING_PRESETS = {
    guitar:  { label: 'guitar',   midi: [40, 45, 50, 55, 59, 64], key: true, drop: true },  // E2 A2 D3 G3 B3 E4
    openE:   { label: 'open E',   midi: [40, 47, 52, 56, 59, 64], key: true },              // E2 B2 E3 G#3 B3 E4
    bass:    { label: 'bass',     midi: [28, 33, 38, 43], key: true, drop: true },          // E1 A1 D2 G2
    steelE9: { label: 'steel E9', midi: [47, 50, 52, 54, 56, 59, 64, 68, 63, 66] },  // strings 10→1: B2 D3 E3 F#3 G#3 B3 E4 G#4 D#4 F#4
  };
  // Strings-mode key picker: semitone shift of the whole set (from E).
  const STRING_KEYS = [
    { off:  0, label: 'E' },  { off: -1, label: 'E♭' }, { off: -2, label: 'D' },
    { off: -3, label: 'D♭' }, { off: -4, label: 'C' },  { off: -5, label: 'B' },
  ];
  // The active string set's MIDI notes after the key shift + drop option.
  function stringSetMidi() {
    const preset = STRING_PRESETS[model.tunerStrings] || STRING_PRESETS.guitar;
    const off = preset.key ? model.tunerKey : 0;
    const midi = preset.midi.map(m => m + off);
    if (preset.drop && model.tunerDrop) midi[0] -= 2;   // lowest string is first (sets run low→high)
    return midi;
  }
  const CHORD_OCTS = [2, 3, 4, 5];   // octaves scanned to auto-pick each chord tone's register
  const MAX_LANES  = 12;             // upper bound (steel E9 = 10)
  const TUNER_LANE_PX = 26;          // lane height (CSS px) in poly modes
  const _lanes = [];                 // active lane targets (see rebuildLanes)
  let _lanesDirty = true;            // rebuild on mode / chord / strings / temperament change
  const _dem = { mag: 0, phase: 0 }; // demod scratch (allocation-free)
  let _miniKey = null;               // last mini aggregate (throttles mini DOM writes)
  let _miniNote = '';                // mini square display: the primary note
  let _miniPhase = null;             // primary note's demod phase (null = unvoiced) → mini strobe band
  let _polyDispLastMs = 0;           // throttle for the per-lane cents readout (mono cadence)

  function persistTunerChord() { try { lsSet(TUNERCHORD_KEY, JSON.stringify(model.tunerChord)); } catch {} }
  function setTunerMode(m) {
    model.tunerMode = (m === 'chord' || m === 'strings' || m === 'chromatic') ? m : 'mono';
    lsSet(TUNERMODE_KEY, model.tunerMode);
    applyTunerMode();
  }
  // Rebuild lanes + size the strobe canvas to the current lane count. Called on
  // mode switch AND on target-selection change (a new chord/string set can change
  // the lane count, so the canvas has to grow/shrink with it).
  function resizeStrobeForLanes() {
    if (!strobeCanvas) return;
    if (model.tunerMode === 'mono') { strobeCanvas.style.height = ''; return; }
    rebuildLanes();
    strobeCanvas.style.height = Math.max(46, _lanes.length * TUNER_LANE_PX) + 'px';
  }
  // Toggle mode-specific chrome + resize the strobe for the lane count.
  function applyTunerMode() {
    const m = model.tunerMode;
    if (tunerModeBtns) for (const k in tunerModeBtns) tunerModeBtns[k].classList.toggle('active', k === m);
    if (tunerChordCtl)  tunerChordCtl.style.display  = m === 'chord'   ? '' : 'none';
    if (tunerStringCtl) tunerStringCtl.style.display = m === 'strings' ? '' : 'none';
    if (tunerReadoutEl) tunerReadoutEl.style.display = m === 'mono'    ? '' : 'none';
    // The range only bounds pitch DETECTION, which only mono does — the poly
    // modes demodulate declared targets and never search for a note.
    if (tunerRangeCtl)  tunerRangeCtl.style.display  = m === 'mono'    ? '' : 'none';
    _lanesDirty = true;
    resizeStrobeForLanes();
    _miniKey = null;
    _strobe.voiced = false; _strobe.inTune = false; _strobe.near = false;
  }

  function buildTunerUI() {
    if (!tunerEl || tunerEl.children.length) return;
    // Mode bar — segmented mode buttons + per-mode target pickers + tuner mute.
    const bar = document.createElement('div'); bar.className = 'rig-tuner-modebar';
    tunerModeBtns = {};
    const modes = document.createElement('div'); modes.className = 'rig-tuner-modes';
    const MODE_LABELS = { mono: 'mono', chord: 'chord', strings: 'strings', chromatic: 'chroma' };
    for (const m of ['mono', 'chord', 'strings', 'chromatic']) {
      const b = document.createElement('button');
      b.type = 'button'; b.className = 'ctrl-btn rig-tuner-mode'; b.textContent = MODE_LABELS[m];
      b.title = m === 'mono' ? 'Single-note strobe — detects and tunes whatever you play'
        : m === 'chord' ? 'Polytuner — strum a chord, tune every chord tone at once (temperament-aware)'
        : m === 'strings' ? 'Polytuner — one lane per string of the selected tuning'
        : 'Polytuner — all 12 chromatic notes at once, each targeting its custom temperament offset. Tune every string / pedal / knee-lever stop (steel-friendly).';
      b.addEventListener('click', () => setTunerMode(m));
      tunerModeBtns[m] = b; modes.appendChild(b);
    }
    // Chord picker (root + quality).
    tunerChordCtl = document.createElement('div'); tunerChordCtl.className = 'rig-tuner-target';
    const rootSel = document.createElement('select'); rootSel.className = 'rig-tuner-sel'; rootSel.title = 'Chord root';
    NOTE_NAMES.forEach((nm, pc) => { const o = document.createElement('option'); o.value = String(pc); o.textContent = nm; rootSel.appendChild(o); });
    rootSel.value = String(model.tunerChord.root);
    rootSel.addEventListener('change', () => { model.tunerChord.root = ((parseInt(rootSel.value, 10) || 0) % 12 + 12) % 12; persistTunerChord(); resizeStrobeForLanes(); });
    const qualSel = document.createElement('select'); qualSel.className = 'rig-tuner-sel'; qualSel.title = 'Chord quality';
    for (const [k, v] of Object.entries(CHORD_QUALITIES)) { const o = document.createElement('option'); o.value = k; o.textContent = v.label; qualSel.appendChild(o); }
    qualSel.value = CHORD_QUALITIES[model.tunerChord.quality] ? model.tunerChord.quality : 'maj';
    qualSel.addEventListener('change', () => { model.tunerChord.quality = qualSel.value; persistTunerChord(); resizeStrobeForLanes(); });
    tunerChordCtl.append(rootSel, qualSel);
    // String-set picker.
    tunerStringCtl = document.createElement('div'); tunerStringCtl.className = 'rig-tuner-target';
    const strSel = document.createElement('select'); strSel.className = 'rig-tuner-sel'; strSel.title = 'String set / tuning';
    for (const [k, v] of Object.entries(STRING_PRESETS)) { const o = document.createElement('option'); o.value = k; o.textContent = v.label; strSel.appendChild(o); }
    strSel.value = STRING_PRESETS[model.tunerStrings] ? model.tunerStrings : 'guitar';
    // Key (whole-set transpose) + drop toggle — shown only for sets that take them.
    const keySel = document.createElement('select'); keySel.className = 'rig-tuner-sel';
    keySel.title = 'Tuning key — shift the whole set down (E standard, E♭, D, D♭, C, B)';
    for (const k of STRING_KEYS) { const o = document.createElement('option'); o.value = String(k.off); o.textContent = k.label; keySel.appendChild(o); }
    keySel.value = String(model.tunerKey);
    keySel.addEventListener('change', () => {
      model.tunerKey = Math.max(-5, Math.min(0, parseInt(keySel.value, 10) || 0));
      lsSet(TUNERKEY_KEY, String(model.tunerKey));
      resizeStrobeForLanes();
    });
    const dropBtn = document.createElement('button');
    dropBtn.type = 'button'; dropBtn.className = 'ctrl-btn rig-tuner-drop'; dropBtn.textContent = 'drop';
    dropBtn.title = 'Drop tuning — lowest string down a whole step (drop D in E standard, drop D♭ in E♭…)';
    const refreshStringOpts = () => {
      const preset = STRING_PRESETS[model.tunerStrings] || STRING_PRESETS.guitar;
      keySel.style.display  = preset.key  ? '' : 'none';
      dropBtn.style.display = preset.drop ? '' : 'none';
      dropBtn.classList.toggle('active', !!model.tunerDrop);
    };
    dropBtn.addEventListener('click', () => {
      model.tunerDrop = !model.tunerDrop;
      lsSet(TUNERDROP_KEY, model.tunerDrop ? '1' : '0');
      refreshStringOpts();
      resizeStrobeForLanes();
    });
    strSel.addEventListener('change', () => { model.tunerStrings = strSel.value; lsSet(TUNERSTRINGS_KEY, model.tunerStrings); refreshStringOpts(); resizeStrobeForLanes(); });
    refreshStringOpts();
    tunerStringCtl.append(strSel, keySel, dropBtn);
    // Mono detection range — the narrower the window, the harder it is for a
    // ringing low string to steal the peak from the thin high one you plucked.
    tunerRangeCtl = document.createElement('div'); tunerRangeCtl.className = 'rig-tuner-target';
    const rngSel = document.createElement('select'); rngSel.className = 'rig-tuner-sel';
    rngSel.title = 'Detection range — bound the note search to the instrument in your hands. '
      + 'steel: G#2–A5 (pedal steel) · gtr: E2–E6 · bass: B0–G#4 · wide: everything. '
      + 'Narrower = high notes register far more readily and read to the cent.';
    for (const [k, v] of Object.entries(TUNER_RANGES)) { const o = document.createElement('option'); o.value = k; o.textContent = v.label; rngSel.appendChild(o); }
    rngSel.value = TUNER_RANGES[model.tunerRange] ? model.tunerRange : 'steel';
    rngSel.addEventListener('change', () => {
      model.tunerRange = rngSel.value;
      lsSet(TUNERRANGE_KEY, model.tunerRange);
      _det.key = '';                                   // force a geometry rebuild
      _tunerNoteKey = ''; _tunerGoodMs = 0;            // drop the held note
    });
    tunerRangeCtl.append(rngSel);
    _tunerMuteBtn = document.createElement('button');
    _tunerMuteBtn.type = 'button'; _tunerMuteBtn.className = 'ctrl-btn rig-tuner-mute';
    _tunerMuteBtn.addEventListener('click', () => {
      model.tunerMute = !model.tunerMute;
      lsSet(TUNERMUTE_KEY, model.tunerMute ? '1' : '0');
      applyTunerMute();
    });
    refreshTunerMuteBtn();
    bar.append(modes, tunerChordCtl, tunerStringCtl, tunerRangeCtl, _tunerMuteBtn);
    // Mono readout (note · cents · Hz · target) — hidden in poly modes.
    const row = document.createElement('div'); row.className = 'rig-tuner-readout';
    tunerNoteEl = document.createElement('span'); tunerNoteEl.className = 'rig-tuner-note'; tunerNoteEl.textContent = '—';
    tunerCentsEl = document.createElement('span'); tunerCentsEl.className = 'rig-tuner-cents'; tunerCentsEl.textContent = 'play a note';
    tunerHzEl   = document.createElement('span'); tunerHzEl.className   = 'rig-tuner-hz';
    tunerTgtEl  = document.createElement('span'); tunerTgtEl.className  = 'rig-tuner-tgt';
    row.append(tunerNoteEl, tunerCentsEl, tunerHzEl, tunerTgtEl);
    tunerReadoutEl = row;
    strobeCanvas = document.createElement('canvas');
    strobeCanvas.className = 'rig-strobe';
    strobeCanvas.title = 'Strobe tuner — bands freeze when in tune, drift right when sharp / left when flat';
    tunerEl.append(bar, row, strobeCanvas);
    applyTunerMode();
  }
  // Target cents offset for a note class under the active temperament.
  function temperOffset(noteClass) { return model.temperament === 'custom' ? (model.customCents[noteClass] | 0) : 0; }
  // Ideal frequency of a MIDI note under the active reference pitch + temperament.
  function noteFreq(midi) { return model.refPitch * Math.pow(2, (midi - 69) / 12 + temperOffset(((midi % 12) + 12) % 12) / 1200); }
  function noteTarget(midi) {
    const cls = ((midi % 12) + 12) % 12;
    return { cls, octave: Math.floor(midi / 12) - 1, midi, fRef: noteFreq(midi), label: NOTE_NAMES[cls] + (Math.floor(midi / 12) - 1) };
  }
  function makeLane(midi, candidates) {
    const t = noteTarget(midi);
    return { cls: t.cls, octave: t.octave, midi: t.midi, fRef: t.fRef, label: t.label, candidates: candidates || null,
             mag: 0, phase: 0, prevPhase: 0, prevT: -1, prevF: 0, prevVoiced: false, centsSmooth: 0,
             dispCents: 0, dispVoiced: false, dispAmb: false, ambiguous: false, coarseHz: 0,
             voiced: false, inTune: false, near: false };
  }
  // (Re)build the lane list from the current mode + target selection.
  function rebuildLanes() {
    _lanes.length = 0;
    if (model.tunerMode === 'strings') {
      for (const midi of stringSetMidi()) _lanes.push(makeLane(midi, null));
    } else if (model.tunerMode === 'chromatic') {
      // All 12 pitch classes, each auto-tracking whichever octave is sounding —
      // so any string / pedal / knee-lever stop registers on its note's lane,
      // targeting that note's custom temperament offset. (A note below the scan
      // range still locks via its octave harmonic, which carries the same cents
      // error, so low universal strings read correctly.)
      for (let cls = 0; cls < 12; cls++) {
        const candidates = CHORD_OCTS.map(oct => cls + 12 * (oct + 1));
        _lanes.push(makeLane(candidates[1] ?? candidates[0], candidates));
      }
    } else if (model.tunerMode === 'chord') {
      const q = CHORD_QUALITIES[model.tunerChord.quality] || CHORD_QUALITIES.maj;
      const seen = new Set();
      for (const iv of q.iv) {
        const cls = (model.tunerChord.root + iv) % 12;
        if (seen.has(cls)) continue; seen.add(cls);
        const candidates = CHORD_OCTS.map(oct => cls + 12 * (oct + 1));
        _lanes.push(makeLane(candidates[1] ?? candidates[0], candidates));
      }
    }
    if (_lanes.length > MAX_LANES) _lanes.length = MAX_LANES;
    _lanesDirty = false;
  }
  // Hann windows keyed by length. Demod lengths are quantized to powers of two
  // (see demodLen) so this holds ~3 entries for a given range.
  const _winCache = new Map();
  function hannWin(n) {
    let w = _winCache.get(n);
    if (!w) {
      w = new Float32Array(n);
      for (let i = 0; i < n; i++) w[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (n - 1));
      if (_winCache.size > 8) _winCache.clear();   // sample-rate/analyser change — start over
      _winCache.set(n, w);
    }
    return w;
  }
  // How many samples to demodulate at `f`: a constant number of PERIODS, so
  // every target gets the same capture width in CENTS. A fixed full-buffer
  // window is ±160¢ wide at B2 but only ±53¢ at F#4 — which is exactly why the
  // high steel strings fell out of the polytuner the moment they drifted half a
  // semitone, while the low ones held on. Quantized to a power of two to keep
  // the window cache tiny; a shorter window is also cheaper AND fresher (less
  // of the previous note's ring).
  const DEMOD_PERIODS = 40;
  // Main-lobe half-width of that window, in cents (2/T Hz ÷ f, in cents — the
  // f cancels, which is the whole point). Past this a lane is reading sidelobe.
  const CAPTURE_CENTS = Math.round(1200 * Math.log2(1 + 2 / DEMOD_PERIODS));
  function demodLen(f, sr, cap) {
    if (!(f > 0)) return cap;
    const p = Math.round(Math.log2((DEMOD_PERIODS * sr) / f));
    return Math.min(cap, Math.max(1024, 2 ** Math.max(0, Math.min(20, p))));
  }
  // I/Q demodulate `len` samples of `buf` starting at `start`, at frequency `f`,
  // clock-anchored to `t0`. Writes _dem {mag,phase} and returns it. atan2(-Q,I)
  // makes the phase advance at 2π(fIn−fRef) so SHARP drifts the stripes right,
  // flat left (Peterson convention); frozen = in tune. The window START is a
  // fixed number of samples behind `t0`, so the anchor carries a constant phase
  // offset per target — drift (the thing we measure) is untouched.
  function demodIQ(buf, start, len, win, sr, t0, f) {
    if (!(f > 0) || f > sr * 0.45) { _dem.mag = 0; _dem.phase = 0; _dem.amp = 0; return _dem; }
    const w = (2 * Math.PI * f) / sr;
    const cw = Math.cos(w), sw = Math.sin(w);
    const ang = 2 * Math.PI * ((f * t0) % 1);
    let cr = Math.cos(ang), si = Math.sin(ang);
    let I = 0, Q = 0;
    for (let i = 0; i < len; i++) {
      const x = buf[start + i] * win[i];
      I += x * cr; Q += x * si;
      const ncr = cr * cw - si * sw; si = si * cw + cr * sw; cr = ncr;
    }
    _dem.mag = Math.sqrt(I * I + Q * Q);
    _dem.phase = Math.atan2(-Q, I);
    // Peak amplitude of a sinusoid at f (Σ hann = len/2 ⇒ |I+jQ| ≈ A·len/4).
    // Normalising here is what lets lanes with DIFFERENT window lengths — and
    // the octave candidates in chord mode — be compared to each other at all.
    _dem.amp = (4 * _dem.mag) / len;
    return _dem;
  }
  // Demod the NEWEST samples of the analyser buffer at `f`, with the window
  // length picked for `f`. A plucked note lives at the END of the buffer.
  function demodAt(buf, n, sr, t0, f) {
    const len = demodLen(f, sr, n);
    return demodIQ(buf, n - len, len, hannWin(len), sr, t0, f);
  }
  // Wrap-free coarse pitch error for a target, in Hz: sweep the demod amplitude
  // across the capture window and parabolically interpolate the peak. Only good
  // to a few cents — the phase drift is the precise measurement — but it has no
  // 2π ambiguity, which is exactly what's needed to tell a small error from a
  // large one that wrapped. Runs on the calm readout tick, not per frame.
  const COARSE_HALF = 5;                               // probes either side of fRef
  const _coarseAmps = new Float32Array(COARSE_HALF * 2 + 1);
  function coarseErrHz(buf, n, sr, t0, fRef, len, a0) {
    const w = hannWin(len), start = n - len;
    const step = (fRef * (2 ** (CAPTURE_CENTS / 1200) - 1)) / COARSE_HALF;
    const amps = _coarseAmps;
    amps[COARSE_HALF] = a0;
    let best = 0, bestA = a0;
    for (let k = -COARSE_HALF; k <= COARSE_HALF; k++) {
      if (k === 0) continue;
      const a = demodIQ(buf, start, len, w, sr, t0, fRef + k * step).amp;
      amps[k + COARSE_HALF] = a;
      if (a > bestA) { bestA = a; best = k; }
    }
    const i = best + COARSE_HALF;
    const y0 = i > 0 ? amps[i - 1] : 0, y1 = amps[i], y2 = i < amps.length - 1 ? amps[i + 1] : 0;
    const d = y0 + y2 - 2 * y1;
    let frac = d ? (0.5 * (y0 - y2)) / d : 0;
    if (!Number.isFinite(frac) || Math.abs(frac) > 1) frac = 0;
    return (best + frac) * step;
  }
  // ── mono pitch detection ───────────────────────────────────────────────────
  // Normalised-square-difference (McLeod NSDF) autocorrelation over the active
  // range, then a fractional-lag refinement. Three things here exist for the
  // high notes specifically:
  //
  //  1. The lag search is bounded by the RANGE, so a ringing low string can't
  //     out-correlate the thin high one you just plucked.
  //  2. Decimation is derived from the range instead of being a fixed ×2. At the
  //     top of the steel's range one whole lag step at 24 kHz is ~63¢ — a note
  //     can't even be identified reliably, let alone read to ±3¢. A range that
  //     tops out under ~1.5 kHz runs at full rate.
  //  3. The peak is NORMALISED (per-lag energy, from prefix sums), so the
  //     confidence test is about periodicity, not level — a quiet high string
  //     clears the same bar as a loud low one.
  const _det = { key: '', dec: 1, sr: 0, win: 0, minLag: 0, maxLag: 0 };
  const DET_BUDGET = 6e6;      // lag-loop multiply-adds per detection tick
  const DET_PERIODS = 6;       // window length, in periods of the LOWEST note
  function tunerRange() { return TUNER_RANGES[model.tunerRange] || TUNER_RANGES.steel; }
  function detectorGeometry(sr, n) {
    const key = `${sr}|${n}|${model.tunerRange}`;
    if (_det.key === key) return _det;
    const r = tunerRange();
    // Start from the resolution the top of the range needs (≥32 samples per
    // period at fMax ⇒ ≤54¢ per lag step before interpolation), then decimate
    // further only if the lag loop would blow the per-tick budget — which only
    // a very low fMin ('wide', 'bass') actually does.
    let dec = Math.max(1, Math.floor(sr / (32 * r.hi)));
    let sd = 0, minLag = 0, maxLag = 0, win = 0;
    for (;;) {
      sd = sr / dec;
      const avail = Math.floor(n / dec);
      minLag = Math.max(2, Math.floor(sd / r.hi));
      maxLag = Math.min(avail - 1, Math.ceil(sd / r.lo));
      win = Math.min(avail, Math.max(2048, maxLag * DET_PERIODS));
      if (dec >= 8 || win * Math.max(1, maxLag - minLag) <= DET_BUDGET) break;
      dec++;
    }
    _det.key = key; _det.dec = dec; _det.sr = sd;
    _det.win = win; _det.minLag = minLag; _det.maxLag = maxLag;
    return _det;
  }
  let _tunerSq = null, _tunerCorr = null;
  /** @returns {number} detected fundamental in Hz, or -1 (quiet / aperiodic). */
  function detectPitch(buf, n, sampleRate) {
    const geo = detectorGeometry(sampleRate, n);
    const { dec, sr, win, minLag, maxLag } = geo;
    if (maxLag <= minLag + 1 || win <= maxLag) return -1;
    if (!tunerDec || tunerDec.length !== win) {
      tunerDec = new Float32Array(win);
      _tunerSq  = new Float64Array(win + 1);
    }
    if (!_tunerCorr || _tunerCorr.length < maxLag + 2) _tunerCorr = new Float32Array(maxLag + 2);
    const corr = _tunerCorr;
    // Decimate the NEWEST win×dec samples (mean of each group = a gentle
    // low-pass). A plucked string decays, so the freshest audio is the note in
    // your hand, not the one before it.
    const off = Math.max(0, n - win * dec);
    let ms = 0;
    for (let i = 0; i < win; i++) {
      let s = 0;
      const base = off + i * dec;
      for (let k = 0; k < dec; k++) s += buf[base + k];
      s /= dec;
      tunerDec[i] = s;
      ms += s * s;
      _tunerSq[i + 1] = _tunerSq[i] + s * s;
    }
    if (Math.sqrt(ms / win) < TUNER_RMS_FLOOR) return -1;
    corr[minLag - 1] = 0; corr[maxLag + 1] = 0;
    let best = -1, bestVal = 0;
    for (let lag = minLag; lag <= maxLag; lag++) {
      const m = win - lag;
      let r = 0;
      for (let i = 0; i < m; i++) r += tunerDec[i] * tunerDec[i + lag];
      // NSDF denominator: energy of BOTH overlapping halves, straight off the
      // prefix sums — level- and decay-independent.
      const e = _tunerSq[m] + (_tunerSq[lag + m] - _tunerSq[lag]);
      const c = e > 1e-12 ? (2 * r) / e : 0;
      corr[lag] = c;
      if (c > bestVal) { bestVal = c; best = lag; }
    }
    if (best < 0 || bestVal < TUNER_CLARITY) return -1;
    // Octave guard: take the FIRST solid local maximum (shortest lag = highest
    // pitch) within 90% of the global best, rather than a sub-octave peak that
    // edges it out — the classic autocorrelation octave-down error, and the
    // reason a high string used to read as the low one droning under it.
    const thresh = bestVal * 0.9;
    for (let lag = minLag + 1; lag < best; lag++) {
      if (corr[lag] >= thresh && corr[lag] >= corr[lag - 1] && corr[lag] >= corr[lag + 1]) { best = lag; break; }
    }
    // Parabolic seed, then a fine fractional-lag search. Interpolating three
    // integer lags isn't enough up top (a whole step is ~32¢ at A5 even at full
    // rate), and the ±3¢ "in tune" latch has to be reachable there.
    const x1 = corr[best - 1], x2 = corr[best], x3 = corr[best + 1];
    const denom = x1 + x3 - 2 * x2;
    let shift = denom ? 0.5 * (x1 - x3) / denom : 0;
    if (!Number.isFinite(shift) || Math.abs(shift) > 1) shift = 0;
    return sr / refineLag(tunerDec, win, best + shift);
  }
  // Fractional-lag refinement: re-score the normalised correlation on a fine
  // grid around `lag0`, reading the delayed copy with linear interpolation.
  // ~0.6¢ resolution at the top of the steel range, ~0.1¢ at the bottom.
  function refineLag(x, win, lag0) {
    const STEP = 0.02, SPAN = 0.5;
    let bestLag = lag0, bestVal = -Infinity;
    for (let L = lag0 - SPAN; L <= lag0 + SPAN + 1e-9; L += STEP) {
      const li = Math.floor(L);
      if (li < 2) continue;
      const m = win - li - 1;
      if (m <= 0) break;
      const fr = L - li;
      let r = 0, e1 = 0, e2 = 0;
      for (let i = 0; i < m; i++) {
        const a = x[i];
        const b = x[i + li] + (x[i + li + 1] - x[i + li]) * fr;
        r += a * b; e1 += a * a; e2 += b * b;
      }
      const e = e1 + e2;
      const c = e > 1e-12 ? (2 * r) / e : 0;
      if (c > bestVal) { bestVal = c; bestLag = L; }
    }
    return bestLag;
  }
  // Push the mini-tuner readout (throttled by change so poly's per-frame draw
  // doesn't thrash the DOM). `label` is the PRIMARY (loudest voiced) lane's
  // note; sharp/flat direction is carried by the square's strobe band, not
  // the text — so the square is a usable one-note tuner even in mini mode.
  function setMini(voiced, inTune, near, label) {
    const key = `${voiced ? 1 : 0}${inTune ? 1 : 0}${near ? 1 : 0}${label}`;
    if (key === _miniKey) return;
    _miniKey = key;
    _strobe.voiced = voiced; _strobe.inTune = inTune; _strobe.near = near;
    _miniNote = voiced ? label : '';
    refreshMiniTuner();
  }
  // Throttled note pick. Mono: detect the fundamental + drive the text readout.
  // Poly: re-pick each chord tone's loudest octave (auto-register).
  function updateTuner() {
    if (!model.tunerOn) return;
    const an = looperAudio.getTunerAnalyser?.() || looperAudio.getCaptureAnalyser?.();
    if (model.tunerMode === 'mono') updateTunerMono(an);
    else updateTunerPoly(an);
  }
  function updateTunerMono(an) {
    if (!tunerNoteEl) return;
    const clear = (msg) => {
      tunerNoteEl.textContent = '—'; tunerNoteEl.style.color = '';
      if (tunerHzEl) tunerHzEl.textContent = ''; if (tunerTgtEl) tunerTgtEl.textContent = '';
      tunerCentsEl.textContent = msg; tunerCentsEl.style.color = '';
      _tunerNoteKey = ''; _tunerGoodMs = 0; _miniNote = '';
      _strobe.voiced = false; _strobe.inTune = false; _strobe.near = false; _strobe.msg = msg;
      refreshMiniTuner();
    };
    if (!an || typeof an.getFloatTimeDomainData !== 'function') { clear('rig signal off'); return; }
    const n = an.fftSize;
    if (!tunerBuf || tunerBuf.length !== n) tunerBuf = new Float32Array(n);
    an.getFloatTimeDomainData(tunerBuf);
    const f = detectPitch(tunerBuf, n, an.context?.sampleRate || 48000);
    const now = typeof performance !== 'undefined' ? performance.now() : 0;
    if (f <= 0) {
      // Note-hold — keep the last note (and the strobe locked to it) while a
      // plucked string decays past the clarity bar. The strobe reads pitch from
      // phase, so it stays live and accurate through the whole hold.
      if (_strobe.voiced && _strobe.fRef > 0 && now - _tunerGoodMs < TUNER_HOLD_MS) return;
      clear('play a note');
      return;
    }
    _tunerGoodMs = now;
    const midi = 69 + 12 * Math.log2(f / model.refPitch);
    const rounded = Math.round(midi);
    const cls = ((rounded % 12) + 12) % 12;
    const octave = Math.floor(rounded / 12) - 1;
    const rawCents = (midi - rounded) * 100;                // deviation from ET
    const target = temperOffset(cls);                      // sweetened target offset
    let err = rawCents - target;                           // deviation from the target
    // Smooth within a held note (snap on note change) to calm the readout.
    const key = `${cls}.${octave}`;
    err = key === _tunerNoteKey ? _tunerErrSmooth * (1 - TUNER_READOUT_EMA) + err * TUNER_READOUT_EMA : err;
    _tunerNoteKey = key; _tunerErrSmooth = err;
    const shown = Math.round(err);
    const inTune = Math.abs(err) <= 3;
    const near   = Math.abs(err) <= 12;
    const good = 'var(--green)';
    tunerNoteEl.textContent = `${NOTE_NAMES[cls]}${octave}`;
    tunerNoteEl.style.color = inTune ? good : '';
    if (tunerHzEl) tunerHzEl.textContent = `${f.toFixed(1)} Hz`;
    if (tunerTgtEl) tunerTgtEl.textContent = `tgt ${target > 0 ? '+' : ''}${target}¢`;
    tunerCentsEl.textContent = `${shown > 0 ? '+' : ''}${shown}¢`;
    tunerCentsEl.style.color = inTune ? good : (near ? '#fbbf24' : 'var(--pink)');
    // The strobe locks to the note's IDEAL frequency (temperament-aware), so the
    // bands measure the true pitch error continuously, independent of `err`.
    _strobe.fRef    = noteFreq(rounded);
    _strobe.voiced  = true;
    _strobe.inTune  = inTune;
    _strobe.near    = near;
    // Mini square: the note; which way it's off shows as the square's strobe
    // band drift (fed per frame by drawStrobeMono).
    _miniNote = `${NOTE_NAMES[cls]}${octave}`;
    refreshMiniTuner();
  }
  function updateTunerPoly(an) {
    if (_lanesDirty) rebuildLanes();
    if (!an || typeof an.getFloatTimeDomainData !== 'function' || !_lanes.length) {
      for (const L of _lanes) { L.voiced = false; L.prevVoiced = false; }
      setMini(false, false, false, '');
      return;
    }
    if (model.tunerMode === 'strings') return;   // strings lanes are fixed — no octave pick
    // Chord mode: follow whichever octave you actually strummed for each tone.
    const n = an.fftSize;
    if (!tunerBuf || tunerBuf.length !== n) tunerBuf = new Float32Array(n);
    an.getFloatTimeDomainData(tunerBuf);
    const sr = an.context?.sampleRate || 48000;
    const t0 = an.context?.currentTime || 0;
    for (const L of _lanes) {
      if (!L.candidates) continue;
      // Compare AMPLITUDES, not raw magnitudes — each octave demodulates over a
      // different window length, so the raw magnitudes aren't commensurable.
      let bestMidi = L.midi, bestMag = -1, curMag = 0;
      for (const midi of L.candidates) {
        const mag = demodAt(tunerBuf, n, sr, t0, noteFreq(midi)).amp;
        if (midi === L.midi) curMag = mag;
        if (mag > bestMag) { bestMag = mag; bestMidi = midi; }
      }
      // Stickiness: only jump register if the new octave is clearly louder, so a
      // near-tie doesn't flip the lane frame to frame.
      if (bestMidi !== L.midi && bestMag > curMag * 1.4) {
        const t = noteTarget(bestMidi);
        L.midi = t.midi; L.octave = t.octave; L.fRef = t.fRef; L.label = t.label;
        L.prevT = -1; L.prevVoiced = false;   // fRef jumped — reset drift tracking
      }
    }
  }
  // Per-frame strobe painter — mono (3 octave bands) or poly (one lane / target).
  function drawStrobe() {
    const cv = strobeCanvas; if (!cv) return;
    if (!strobe2d) strobe2d = cv.getContext('2d');
    const g = strobe2d; if (!g) return;
    // Self-healing size (the canvas was display:none until the tuner opened).
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const wantW = Math.max(1, Math.round((cv.clientWidth || 300) * dpr));
    const wantH = Math.max(1, Math.round((cv.clientHeight || 46) * dpr));
    if (cv.width !== wantW || cv.height !== wantH) { cv.width = wantW; cv.height = wantH; }
    const W = cv.width, H = cv.height;
    g.clearRect(0, 0, W, H);
    if (model.tunerMode === 'mono') drawStrobeMono(g, W, H, dpr);
    else drawStrobePoly(g, W, H, dpr);
    drawMiniStrobe();   // the pedalboard square's band rides the same frame
  }
  function drawStrobeMono(g, W, H, dpr) {
    const an = looperAudio.getTunerAnalyser?.() || looperAudio.getCaptureAnalyser?.();
    if (!_strobe.voiced || !an || !(_strobe.fRef > 0) || typeof an.getFloatTimeDomainData !== 'function') {
      _miniPhase = null;
      drawStrobeIdle(g, W, H, STROBE_BANDS);
      return;
    }
    const n = an.fftSize;
    if (!tunerBuf || tunerBuf.length !== n) tunerBuf = new Float32Array(n);
    an.getFloatTimeDomainData(tunerBuf);
    const sr = an.context?.sampleRate || 48000;
    const t0 = (an.context?.currentTime || 0);   // audio-clock anchor → phase continuity
    const bandH = H / STROBE_BANDS;
    const period = Math.max(10 * dpr, bandH * 0.92);   // stripe period (px)
    const inTune = _strobe.inTune;
    const baseColor = inTune ? [52, 211, 153] : (_strobe.near ? [251, 191, 36] : [167, 139, 250]);
    let maxMag = 1e-9;
    const mags = _strobeMags, phs = _strobePhs;
    for (let b = 0; b < STROBE_BANDS; b++) {
      const fb = _strobe.fRef * (1 << b);
      if (fb > sr * 0.45) { mags[b] = 0; phs[b] = 0; continue; }
      // Amplitude (not raw magnitude): each band picks its own window length, so
      // only the normalised value can drive the cross-band opacity below. The
      // ×2/×4 bands are the FINE indicators — on a fixed full-length window they
      // sat only ±6¢ wide at the top of the steel's range and simply went dark.
      demodAt(tunerBuf, n, sr, t0, fb);
      mags[b] = _dem.amp; phs[b] = _dem.phase;
      if (mags[b] > maxMag) maxMag = mags[b];
    }
    _miniPhase = phs[0];   // ×1 fundamental band drives the square's mini strobe
    for (let b = 0; b < STROBE_BANDS; b++) {
      const y = b * bandH;
      // Band opacity follows its share of energy so weak harmonics fade out
      // rather than flickering as noise.
      const rel = mags[b] / maxMag;
      const alpha = 0.12 + 0.78 * Math.min(1, rel);
      // Frozen when in tune; otherwise the phase drifts → stripes scroll.
      const off = ((phs[b] / (2 * Math.PI)) % 1 + 1) % 1 * period;
      g.fillStyle = `rgba(${baseColor[0]},${baseColor[1]},${baseColor[2]},${alpha.toFixed(3)})`;
      for (let x = -period + off; x < W; x += period) {
        g.fillRect(x, y + bandH * 0.12, period * 0.5, bandH * 0.76);
      }
    }
    if (inTune) {
      g.strokeStyle = 'rgba(52,211,153,0.9)';
      g.lineWidth = Math.max(1, Math.round(dpr));
      g.strokeRect(g.lineWidth, g.lineWidth, W - 2 * g.lineWidth, H - 2 * g.lineWidth);
    }
  }
  function drawStrobePoly(g, W, H, dpr) {
    if (_lanesDirty) rebuildLanes();
    const an = looperAudio.getTunerAnalyser?.() || looperAudio.getCaptureAnalyser?.();
    if (!_lanes.length || !an || typeof an.getFloatTimeDomainData !== 'function') {
      _miniPhase = null;
      drawStrobeIdle(g, W, H, Math.max(1, _lanes.length || STROBE_BANDS));
      setMini(false, false, false, '');
      return;
    }
    const n = an.fftSize;
    if (!tunerBuf || tunerBuf.length !== n) tunerBuf = new Float32Array(n);
    an.getFloatTimeDomainData(tunerBuf);
    // Silence gate — a quiet buffer means "nothing playing", so lanes fade.
    let energy = 0; for (let i = 0; i < n; i++) energy += tunerBuf[i] * tunerBuf[i];
    const rms = Math.sqrt(energy / n);
    const sr = an.context?.sampleRate || 48000;
    const t0 = an.context?.currentTime || 0;
    const N = _lanes.length;
    const laneH = H / N;
    const period = Math.max(9 * dpr, laneH * 0.7);
    const stripeL = 34 * dpr, stripeR = W - 42 * dpr;
    // Refresh the numeric cents readout at the mono tuner's calm cadence (not
    // per-frame) so the far-right number doesn't jitter — the strobe stripes
    // still animate every frame. `dispCents` is the shown value; `centsSmooth`
    // stays per-frame for the freeze/colour state.
    const dnow = (typeof performance !== 'undefined' ? performance.now() : 0);
    const dispTick = dnow - _polyDispLastMs >= TUNER_INTERVAL_MS;
    if (dispTick) _polyDispLastMs = dnow;
    const MONO = 'ui-monospace, SFMono-Regular, Menlo, monospace';
    const labelFont = `${Math.max(9, Math.round(Math.min(laneH * 0.5, 15 * dpr)))}px ${MONO}`;
    const centsFont = `${Math.max(11, Math.round(Math.min(laneH * 0.72, 20 * dpr)))}px ${MONO}`;
    let maxMag = 1e-9;
    for (const L of _lanes) {
      demodAt(tunerBuf, n, sr, t0, L.fRef);
      L.mag = _dem.amp; L.phase = _dem.phase;   // amp: lanes use different window lengths
      if (L.mag > maxMag) maxMag = L.mag;
    }
    let prim = null;   // loudest voiced lane — the mini square's readout
    g.textBaseline = 'middle';
    for (let i = 0; i < N; i++) {
      const L = _lanes[i];
      // Lanes render pitch-up = up: _lanes[0] (the first/lowest target) draws
      // at the BOTTOM row, so low notes sit low on the chart. (Steel E9 stores
      // strings 10→1 for the same reason — see STRING_PRESETS.)
      const y = (N - 1 - i) * laneH;
      const rel = L.mag / maxMag;
      // Voiced gate. The old test was purely RELATIVE to the loudest lane
      // (rel > 0.22), which is backwards on a pedal steel: the plain high
      // strings (E9 1st + 3rd) put out far less than the wound low ones, so a
      // freshly-plucked high string sat under a low string still ringing from
      // two bars ago and its lane never lit. Now a lane must clear an ABSOLUTE
      // amplitude floor as well, but only a much lower relative share — a quiet
      // string registers on its own merits, while broadband noise (which spreads
      // across every lane at once, never concentrating in one) still can't.
      const voiced = rms > TUNER_RMS_FLOOR && L.mag > 0.0015 && rel > 0.08;
      // Per-lane cents from the strobe drift rate: Δphase/Δt (audio clock) is the
      // Hz error → cents. Skip the frame the target frequency jumped (auto-octave).
      // Δφ across frames is precise but only unambiguous below π per FRAME, and
      // a lane now stays lit far past that up top (its window is sized in
      // periods, not samples). Past the wrap a badly-out string reads as a small
      // error of the WRONG sign — a false green, the one failure a tuner must
      // never have. So each lane also carries a wrap-free coarse error, taken on
      // the calm readout tick, and the drift is unwrapped toward it. Cheap: a
      // handful of extra demods 7×/sec, not per frame.
      if (dispTick) L.coarseHz = voiced ? coarseErrHz(tunerBuf, n, sr, t0, L.fRef, demodLen(L.fRef, sr, n), L.mag) : 0;
      if (voiced && L.prevVoiced && L.prevF === L.fRef && L.prevT >= 0 && t0 > L.prevT) {
        const dt = t0 - L.prevT;
        let dph = L.phase - L.prevPhase;
        dph = ((dph + Math.PI) % (2 * Math.PI) + 2 * Math.PI) % (2 * Math.PI) - Math.PI;   // wrap to (−π,π]
        const expect = 2 * Math.PI * L.coarseHz * dt;
        let dw = dph - expect;
        dw = ((dw + Math.PI) % (2 * Math.PI) + 2 * Math.PI) % (2 * Math.PI) - Math.PI;
        const driftHz = (expect + dw) / (2 * Math.PI * dt);
        let cents = 1200 * Math.log2((L.fRef + driftHz) / L.fRef);
        if (!isFinite(cents)) cents = 0;
        // Outside the demod's capture width the lane is reading sidelobe, not
        // the note — say "far out" rather than print a number we don't have.
        const amb = Math.abs(1200 * Math.log2((L.fRef + L.coarseHz) / L.fRef)) > CAPTURE_CENTS;
        L.ambiguous = amb;
        L.centsSmooth = amb ? 99 : (L.centsSmooth * 0.6 + Math.max(-99, Math.min(99, cents)) * 0.4);
      } else if (!voiced) {
        L.centsSmooth = 0;
        L.ambiguous = false;
      }
      L.prevPhase = L.phase; L.prevT = t0; L.prevF = L.fRef; L.prevVoiced = voiced;
      L.voiced = voiced;
      const cents = L.centsSmooth;
      // Slow, mono-style readout: EMA into dispCents only on the throttle tick;
      // snap when a lane just started sounding (as the mono readout does on a
      // note change) so it doesn't crawl up from 0.
      if (dispTick) {
        const cont = L.dispVoiced && voiced && !L.dispAmb && !L.ambiguous;   // snap in/out of "far out"
        L.dispCents = cont ? (L.dispCents * (1 - TUNER_READOUT_EMA) + cents * TUNER_READOUT_EMA) : cents;
        L.dispVoiced = voiced; L.dispAmb = L.ambiguous;
      }
      const inTune = voiced && Math.abs(cents) <= 4;
      const near = voiced && Math.abs(cents) <= 15;
      L.inTune = inTune; L.near = near;
      if (voiced && (!prim || L.mag > prim.mag)) prim = L;
      const col = inTune ? [52, 211, 153] : near ? [251, 191, 36] : voiced ? [167, 139, 250] : [148, 163, 184];
      const alpha = voiced ? (0.18 + 0.72 * Math.min(1, rel)) : 0.10;
      const off = ((L.phase / (2 * Math.PI)) % 1 + 1) % 1 * period;
      const sy = y + laneH * 0.16, sh = laneH * 0.68;
      g.fillStyle = `rgba(${col[0]},${col[1]},${col[2]},${alpha.toFixed(3)})`;
      for (let x = stripeL - period + off; x < stripeR; x += period) {
        const xx = Math.max(stripeL, x);
        const w = Math.min(x + period * 0.5, stripeR) - xx;
        if (w > 0) g.fillRect(xx, sy, w, sh);
      }
      // Note label (left gutter) + cents (right gutter, larger + calmly updated).
      g.fillStyle = voiced ? `rgba(${col[0]},${col[1]},${col[2]},0.95)` : 'rgba(148,163,184,0.5)';
      g.textAlign = 'left';
      g.font = labelFont;
      g.fillText(L.label, 3 * dpr, y + laneH * 0.5);
      if (voiced) {
        g.textAlign = 'right';
        g.font = centsFont;
        const c = Math.round(L.dispCents);
        g.fillText(L.dispAmb ? '··' : `${c > 0 ? '+' : ''}${c}`, W - 4 * dpr, y + laneH * 0.5);
      }
      if (inTune) {
        g.strokeStyle = 'rgba(52,211,153,0.7)'; g.lineWidth = Math.max(1, Math.round(dpr));
        g.strokeRect(stripeL, sy, stripeR - stripeL, sh);
      }
    }
    // Mini square: the PRIMARY (loudest voiced) lane — its note, its accuracy
    // color, and its live demod phase for the square's strobe band (which way
    // it's off shows as stripe drift, same convention as the lanes).
    _miniPhase = prim ? prim.phase : null;
    if (prim) setMini(true, prim.inTune, prim.near && !prim.inTune, prim.label);
    else setMini(false, false, false, '');
  }
  function drawStrobeIdle(g, W, H, rows) {
    const r = Math.max(1, rows | 0);
    const bandH = H / r;
    const period = Math.max(18, bandH * 0.7);
    g.fillStyle = 'rgba(148,163,184,0.10)';
    for (let b = 0; b < r; b++) {
      const y = b * bandH;
      for (let x = 0; x < W; x += period) g.fillRect(x, y + bandH * 0.16, period * 0.5, bandH * 0.68);
    }
  }

  // ── temperament editor (ET / custom + per-note cent spinners + presets) ────
  let temperToggleBtn = null, temperGridEl = null, temperRefIn = null;
  let temperPresetSel = null, temperPresetDel = null;
  const temperCells = new Array(12).fill(null);
  function persistCustomCents() { lsSet(CUSTOMCENTS_KEY, JSON.stringify(model.customCents)); }
  // Tuner setup presets — named snapshots of temperament + cents + ref pitch.
  // Kept OUT of qualems on purpose (see getConfig): swapping the whole
  // experience never re-tunes the instrument; these are the only way the
  // tuner setup moves.
  function persistTunerPresets(list) { lsSet(TUNERPRESETS_KEY, JSON.stringify(list)); }
  function refreshTunerPresetSel(selectedId) {
    if (!temperPresetSel) return;
    const list = loadTunerPresets();
    temperPresetSel.innerHTML = '';
    const ph = document.createElement('option');
    ph.value = ''; ph.textContent = list.length ? 'presets…' : 'no presets yet';
    temperPresetSel.append(ph);
    for (const p of list) {
      const o = document.createElement('option');
      o.value = p.id; o.textContent = p.name;
      temperPresetSel.append(o);
    }
    temperPresetSel.value = selectedId && list.some((p) => p.id === selectedId) ? selectedId : '';
    if (temperPresetDel) temperPresetDel.style.display = temperPresetSel.value ? '' : 'none';
  }
  function applyTunerPreset(p) {
    for (let i = 0; i < 12; i++) model.customCents[i] = Math.max(-50, Math.min(50, Math.round(+p.cents[i] || 0)));
    persistCustomCents();
    syncTemperCells();
    setRefPitch(p.refPitch);
    if (temperRefIn) temperRefIn.value = model.refPitch.toFixed(1);
    setTemperament(p.temperament);   // marks lanes dirty + refreshes the editor chrome
  }
  function saveTunerPreset() {
    const list = loadTunerPresets();
    const cur = list.find((p) => p.id === temperPresetSel?.value);
    const name = (window.prompt('Tuner preset name', cur?.name || '') || '').trim();
    if (!name) return;
    const preset = sanitizeTunerPreset({
      name, temperament: model.temperament, cents: model.customCents.slice(), refPitch: model.refPitch,
    });
    // Same name overwrites (keeping its id/slot) — mirrors the strudel
    // patterns list, so re-saving "E9 sweet" never piles up duplicates.
    const i = list.findIndex((p) => p.name === preset.name);
    if (i >= 0) { preset.id = list[i].id; list[i] = preset; } else { list.push(preset); }
    persistTunerPresets(list);
    refreshTunerPresetSel(preset.id);
  }
  function deleteTunerPreset() {
    const list = loadTunerPresets();
    const cur = list.find((p) => p.id === temperPresetSel?.value);
    if (!cur || !confirm(`Delete tuner preset "${cur.name}"?`)) return;
    persistTunerPresets(list.filter((p) => p.id !== cur.id));
    refreshTunerPresetSel('');
  }
  function setTemperament(t) {
    model.temperament = t === 'custom' ? 'custom' : 'et';
    lsSet(TEMPER_KEY, model.temperament);
    _lanesDirty = true;   // poly lane target freqs are temperament-aware
    refreshTemperUI();
  }
  function setCustomCent(i, v) {
    model.customCents[i] = Math.max(-50, Math.min(50, (v | 0)));
    _lanesDirty = true;
    persistCustomCents();
  }
  function setRefPitch(v) {
    const f = parseFloat(v);
    if (!Number.isFinite(f)) return;
    model.refPitch = Math.round(Math.max(400, Math.min(480, f)) * 10) / 10;
    _lanesDirty = true;
    lsSet(REFPITCH_KEY, model.refPitch);
  }
  function refreshTemperUI() {
    if (temperToggleBtn) {
      temperToggleBtn.textContent = model.temperament === 'custom' ? 'custom' : 'ET';
      temperToggleBtn.classList.toggle('active', model.temperament === 'custom');
      temperToggleBtn.title = model.temperament === 'custom'
        ? 'Custom temperament — click for Equal Temperament'
        : 'Equal Temperament — click for your custom temperament';
    }
    if (temperGridEl) temperGridEl.style.display = model.temperament === 'custom' ? '' : 'none';
  }
  function buildTemperamentUI() {
    if (!temperEl || temperEl.children.length) return;
    const head = document.createElement('div'); head.className = 'rig-temper-head';
    const lab = document.createElement('span'); lab.className = 'seq-prop-label'; lab.textContent = 'temperament';
    temperToggleBtn = document.createElement('button');
    temperToggleBtn.type = 'button'; temperToggleBtn.className = 'ctrl-btn';
    temperToggleBtn.addEventListener('click', () => setTemperament(model.temperament === 'custom' ? 'et' : 'custom'));
    // Reference pitch (A, Hz) — one-decimal spinner.
    temperRefIn = numInput(model.refPitch.toFixed(1), 400, 480, 0.1);
    temperRefIn.addEventListener('change', () => { setRefPitch(parseFloat(temperRefIn.value)); temperRefIn.value = model.refPitch.toFixed(1); });
    head.append(lab, temperToggleBtn, mk('ref Hz', stepper(temperRefIn, 'change'), 'Reference pitch for A (Hz) — equal-temperament anchor for the tuner.'));

    // Preset row — save / recall named tuner setups. Picking one loads it.
    const presetRow = document.createElement('div'); presetRow.className = 'rig-temper-presets';
    temperPresetSel = document.createElement('select'); temperPresetSel.className = 'rig-tuner-sel';
    temperPresetSel.title = 'Saved tuner setups (temperament + per-note offsets + ref pitch) — pick one to load it';
    temperPresetSel.addEventListener('change', () => {
      const p = loadTunerPresets().find((x) => x.id === temperPresetSel.value);
      if (p) applyTunerPreset(p);
      if (temperPresetDel) temperPresetDel.style.display = temperPresetSel.value ? '' : 'none';
    });
    const presetSave = document.createElement('button');
    presetSave.type = 'button'; presetSave.className = 'ctrl-btn';
    presetSave.textContent = 'save';
    presetSave.title = 'Save the current tuner setup (temperament + per-note offsets + ref pitch) as a named preset — same name overwrites';
    presetSave.addEventListener('click', saveTunerPreset);
    temperPresetDel = document.createElement('button');
    temperPresetDel.type = 'button'; temperPresetDel.className = 'ctrl-btn';
    temperPresetDel.textContent = '🗑';
    temperPresetDel.title = 'Delete the selected tuner preset';
    temperPresetDel.addEventListener('click', deleteTunerPreset);
    presetRow.append(mkLabel('presets'), temperPresetSel, presetSave, temperPresetDel);

    temperGridEl = document.createElement('div'); temperGridEl.className = 'rig-temper-grid';
    for (let i = 0; i < 12; i++) {
      const cell = document.createElement('div'); cell.className = 'rig-temper-cell';
      const nl = document.createElement('span'); nl.className = 'rig-temper-note'; nl.textContent = NOTE_NAMES[i];
      const inp = numInput(model.customCents[i], -50, 50, 1);
      inp.title = `${NOTE_NAMES[i]} cents offset`;
      inp.addEventListener('change', () => { setCustomCent(i, parseInt(inp.value, 10) || 0); inp.value = String(model.customCents[i]); });
      temperCells[i] = inp;
      cell.append(nl, stepper(inp, 'change'));
      temperGridEl.append(cell);
    }
    temperEl.append(head, presetRow, temperGridEl);
    refreshTunerPresetSel('');
    refreshTemperUI();
  }
  function syncTemperCells() {
    for (let i = 0; i < 12; i++) if (temperCells[i]) temperCells[i].value = String(model.customCents[i]);
  }
  function refreshTunerBtn() { if (btnTuner) btnTuner.classList.toggle('active', !!model.tunerOn); }
  // Mute/unmute rig signal output while the tuner is active so the raw
  // instrument doesn't bleed into the mix or visualizers during tuning.
  // The mute piggybacks on the existing signalMuted path — it remembers
  // whether the user had it manually muted beforehand so we don't
  // accidentally unmute on tuner-close.
  let _preTunerMuted = false;
  function applyTunerMute() {
    if (model.tunerOn && model.tunerMute) {
      _preTunerMuted = model.signalMuted;
      if (!model.signalMuted) { looperAudio.setSignalMuted(true); }
    } else {
      if (!_preTunerMuted) { looperAudio.setSignalMuted(model.signalMuted); }
      _preTunerMuted = false;
    }
    refreshInputMuteBtn();
    refreshTunerMuteBtn();
  }
  let _tunerMuteBtn = null;
  function refreshTunerMuteBtn() {
    if (_tunerMuteBtn) {
      _tunerMuteBtn.classList.toggle('active', !!model.tunerMute);
      _tunerMuteBtn.textContent = model.tunerMute ? 'mute' : 'thru';
      _tunerMuteBtn.title = model.tunerMute ? 'Rig output muted while tuning (click for pass-through)' : 'Rig output audible while tuning (click to mute)';
    }
  }
  function toggleTuner(on) {
    model.tunerOn = on == null ? !model.tunerOn : !!on;
    lsSet(TUNER_KEY, model.tunerOn ? '1' : '0');
    if (tunerEl) tunerEl.style.display = model.tunerOn ? '' : 'none';
    // In mini mode the temperament editor stays tucked away; show it only in full.
    if (temperEl) temperEl.style.display = (model.tunerOn && !model.mini) ? '' : 'none';
    if (model.tunerOn) {
      expandSignalSection();   // a collapsed signal body would hide the tuner
      buildTunerUI();
      buildTemperamentUI();
      looperAudio.ensureCaptureOpen(model.deviceId).then(refreshLooperBtn).catch(() => {});
    }
    applyTunerMute();
    refreshTunerBtn();
    refreshMiniTuner();
    // The strobe is driven by the scope rAF — start/stop it as tuner visibility
    // changes so mini stays idle-cheap when the tuner is collapsed.
    syncScopeLoop();
  }

  // ── Freeze / infinite-sustain STACK (Frippertronics) ──────────────────────
  // The `frz` pedal (button / `;`) GRABS the last moment of the processed
  // signal and LAYERS it onto a stack — tap again to layer another pad over
  // the last. `pop` (`'`) removes the top layer with a release fade; re-frz
  // (`\`) replaces the top with a fresh grab; clear releases the whole stack.
  // The engine sums all pads through a constant-RMS bus + brickwall limiter so the
  // stack holds a steady loudness and never clips (looper-audio). Needs the
  // capture ring, so a grab opens capture if the signal fader is up.
  async function freezePush() {
    try { await looperAudio.ensureCaptureOpen(); } catch {}
    const ok = await looperAudio.freezePush();
    refreshFreezeBtn();
    setStatus(ok ? `frozen · ${looperAudio.freezeDepth()} layer${looperAudio.freezeDepth() === 1 ? '' : 's'}`
                 : 'freeze needs the input open (raise the signal fader)');
  }
  function freezePop() {
    if (!looperAudio.isFrozen()) return;
    looperAudio.freezePop();
    refreshFreezeBtn();
    const n = looperAudio.freezeDepth();
    setStatus(n ? `popped · ${n} layer${n === 1 ? '' : 's'} left` : 'freeze cleared');
  }
  async function freezeRegrab() {
    if (!looperAudio.isFrozen()) { await freezePush(); return; }
    try { await looperAudio.ensureCaptureOpen(); } catch {}
    await looperAudio.freezeRegrab();
    refreshFreezeBtn();
    setStatus(`re-froze top · ${looperAudio.freezeDepth()} layer${looperAudio.freezeDepth() === 1 ? '' : 's'}`);
  }
  function freezeClear() {
    if (!looperAudio.isFrozen()) return;
    looperAudio.freezeStop();
    refreshFreezeBtn();
    setStatus(`freeze cleared — fading ${looperAudio.getFreezeConfig().releaseSec}s`);
  }
  // `toggleFreeze` is the pedal button / `;` / MIDI action: it LAYERS a grab.
  const toggleFreeze = freezePush;

  function refreshFreezeBtn() {
    const n = looperAudio.freezeDepth();
    if (btnFreeze) {
      btnFreeze.classList.toggle('active', n > 0);
      btnFreeze.textContent = n > 1 ? `frz${n}` : 'frz';   // depth badge
    }
    if (btnFreezePop) btnFreezePop.disabled = n === 0;
    // Mini-mode mirror (null until the pedalboard view is first built).
    if (miniFreezeBtn) {
      miniFreezeBtn.classList.toggle('active', n > 0);
      miniFreezeBtn.textContent = n > 1 ? `frz${n}` : 'frz';
    }
    if (miniFreezePop) miniFreezePop.disabled = n === 0;
  }

  // Freeze settings row (▾): level / grain / release (persisted) + pop / re-frz / clear.
  function saveFreezeCfg() {
    try { lsSet(FREEZE_KEY, JSON.stringify(looperAudio.getFreezeConfig())); } catch {}
  }
  function initFreezeCfgUI() {
    if (!freezeCfgEl) return;
    const cfg = looperAudio.getFreezeConfig();
    if (freezeLevelEl) freezeLevelEl.value = String(cfg.level);
    const snap = (el, v) => {
      if (!el) return;
      let best = el.options[0]?.value;
      for (const o of el.options) if (Math.abs(parseFloat(o.value) - v) < Math.abs(parseFloat(best) - v)) best = o.value;
      el.value = best;
    };
    snap(freezeGrainEl, cfg.grainSec);
    snap(freezeReleaseEl, cfg.releaseSec);
    freezeLevelEl?.addEventListener('input', () => {
      looperAudio.setFreezeConfig({ level: parseFloat(freezeLevelEl.value) });
      saveFreezeCfg();
    });
    freezeGrainEl?.addEventListener('change', () => {
      looperAudio.setFreezeConfig({ grainSec: parseFloat(freezeGrainEl.value) });
      saveFreezeCfg();
      setStatus('grain applies on the next grab');
    });
    freezeReleaseEl?.addEventListener('change', () => {
      looperAudio.setFreezeConfig({ releaseSec: parseFloat(freezeReleaseEl.value) });
      saveFreezeCfg();
    });
    btnFreezePop?.addEventListener('click', () => { freezePop(); });
    btnFreezeRegrab?.addEventListener('click', () => { freezeRegrab(); });
    btnFreezeClear?.addEventListener('click', () => { freezeClear(); });
    btnFreezeCfg?.addEventListener('click', toggleFreezeCfg);
    applyFreezeCfgOpen();
    refreshFreezeBtn();
  }
  // Freeze settings drawer — same ▸/▾ chevron + persisted state as every other
  // collapsible (it used to read its own style.display as state, with a ▴/▾
  // glyph pair no other toggle used, and forgot itself on reload).
  function applyFreezeCfgOpen() {
    if (freezeCfgEl) freezeCfgEl.style.display = model.freezeCfgOpen ? '' : 'none';
    if (btnFreezeCfg) {
      btnFreezeCfg.textContent = model.freezeCfgOpen ? '▾' : '▸';
      btnFreezeCfg.classList.toggle('collapsed', !model.freezeCfgOpen);
    }
  }
  function toggleFreezeCfg() {
    model.freezeCfgOpen = !model.freezeCfgOpen;
    lsSet(FREEZECFG_KEY, model.freezeCfgOpen ? '1' : '0');
    applyFreezeCfgOpen();
    if (model.freezeCfgOpen) expandSignalSection();   // collapsed signal body would hide it
    autosizeRig(model.freezeCfgOpen ? freezeCfgEl : null);
  }
  initFreezeCfgUI();

  // ── refreshers ───────────────────────────────────────────────────────────
  function refreshTrackRow(track) {
    const el = rowEls.get(track.id);
    if (!el) return;
    const hasBuf = !!track.buffer;
    el.lengthIn.disabled = !hasBuf;
    el.lengthIn.value = hasBuf ? fmtLen(track.length) : '—';
    el.half.disabled = !hasBuf || track.length <= 0.5;
    el.dbl.disabled  = !hasBuf || track.length >= 64;
    el.muteBtn.classList.toggle('muted', !!track.muted);
    el.muteBtn.textContent = track.muted ? 'muted' : 'mute';
    el.muteBtn.title = track.muted ? 'Unmute this track' : 'Mute this track (keeps looping in time)';
    el.gridIn.value = String(track.grid);
    if (el.volSl) el.volSl.value = String(track.volume);
    if (el.panSl) { el.panSl.value = String(track.pan || 0); el.panSl.title = panTitle(track.pan); }
    const mode = track.fitMode || 'once';
    if (el.fillBtn) {
      el.fillBtn.textContent = mode;
      el.fillBtn.classList.toggle('active', mode === 'fit');
    }
    if (el.ppBtn) {
      el.ppBtn.classList.toggle('active', !!track.preservePitch);
      el.ppBtn.textContent = track.preservePitch ? 'keep' : 'vari';
      // Pitch vari/keep only matters when stretching ("fit").
      el.ppBtn.disabled = mode !== 'fit';
    }
    updateTrackRate(track);
    applyCanvasHeight(track);
  }

  // ── varispeed / buffer readouts ────────────────────────────────────────────
  // Mirror of looper-audio's derivePlaybackRate so the row can SHOW why a take
  // plays back sharp/flat: rate = recorded length ÷ the wall-time of `length`
  // cycles at the current tempo. 1.00× = natural; off 1.00× in "vari" is pitch-
  // shifted (the take didn't fill a whole number of cycles, so it's sped to fit).
  function trackRate(t) {
    if (!t.buffer || !t.naturalSeconds || !t.length) return 1;
    const cps = currentCps();
    const targetSec = t.length / (cps > 0 ? cps : 0.5);
    const r = t.naturalSeconds / targetSec;
    return (r > 0 && isFinite(r)) ? r : 1;
  }
  function updateTrackRate(track) {
    const el = rowEls.get(track.id)?.rateEl;
    if (!el) return;
    if (!track.buffer) { el.textContent = '—'; el.className = 'looper-track-rate'; return; }
    // once/tile always play at natural rate — no stretch, no shift.
    if ((track.fitMode || 'once') !== 'fit') {
      el.textContent = '1.00×';
      el.className = 'looper-track-rate';
      return;
    }
    const r = trackRate(track);
    const semis = 12 * Math.log2(r);
    const off = Math.abs(r - 1) > 0.01;
    if (track.preservePitch) {
      // Pitch preserved — only the tempo is stretched, no semitone shift.
      el.textContent = `${r.toFixed(2)}×`;
      el.className = 'looper-track-rate' + (off ? ' stretched' : '');
    } else {
      el.textContent = off ? `${r.toFixed(2)}× ${semis >= 0 ? '+' : ''}${semis.toFixed(1)}st` : `${r.toFixed(2)}×`;
      el.className = 'looper-track-rate' + (Math.abs(semis) > 0.25 ? ' shift' : '');
    }
  }
  // Live "grab" buffer readout: how much lookback is filled vs what a grab needs.
  function updateBufferReadout() {
    const info = looperAudio.getBufferInfo?.() || { capable: false, seconds: 0, capSeconds: 40 };
    if (bufferBtn && looperAudio.isBuffering() && info.capable) {
      bufferBtn.textContent = `buf ● ${Math.floor(info.seconds)}s`;
    }
    if (btnRetro && info.capable) {
      const cps = currentCps() || 0.5;
      const needSec = model.retroCycles / cps;
      const haveCyc = info.seconds * cps;
      const enough = info.seconds >= needSec * 0.98;
      btnRetro.classList.toggle('insufficient', !enough);
      btnRetro.title = `${enough ? 'Grab' : 'Buffer still filling — grab'} what you just played, in ${model.retroCycles}-cyc blocks (~${needSec.toFixed(1)}s each). `
        + `Buffered ${info.seconds.toFixed(0)}s ≈ ${haveCyc.toFixed(1)} cyc.`;
    }
  }
  let _bufRateTimer = null;
  function startBufRateTick() {
    if (_bufRateTimer) return;
    _bufRateTimer = setInterval(() => {
      updateBufferReadout();
      for (const t of model.tracks) updateTrackRate(t);
    }, 500);
  }
  function stopBufRateTick() { if (_bufRateTimer) { clearInterval(_bufRateTimer); _bufRateTimer = null; } }
  function refreshArmIndicators() {
    for (const [id, el] of rowEls) {
      const armed = id === model.armedTrackId;
      el.row.classList.toggle('armed', armed);
      el.armBtn.classList.toggle('armed', armed);
      el.armBtn.textContent = armed ? '●' : '○';
      el.armBtn.title = armed ? 'Armed for recording' : 'Arm this track for recording';
    }
  }
  function refreshAddBtn() {
    if (_addWrap) _addWrap.style.display = hasAnyAudio() ? '' : 'none';
  }
  function syncRenderers() {
    for (const t of model.tracks) {
      const r = renderers.get(t.id);
      if (!r) continue;
      const active = (recording && model.armedTrackId === t.id) || looperAudio.isVoicePlaying(t.id);
      if (active) r.start(); else r.stop();
    }
  }
  function refreshSyncStatus() {
    refreshLoopHeadToggles();   // the delay / transient chips are free-run only
    if (!syncStatusEl) return;
    if (!model.syncStrudel) { syncStatusEl.textContent = ''; syncStatusEl.dataset.state = 'off'; return; }
    const ready = !!syncStrudel?.isReady?.();
    syncStatusEl.textContent = ready ? '· connected' : '· waiting for strudel';
    syncStatusEl.dataset.state = ready ? 'connected' : 'waiting';
  }
  function refreshInputMuteBtn() {
    if (inputMuteBtn) {
      const tunerMuting = model.tunerOn && model.tunerMute && !model.signalMuted;
      const muted = !!model.signalMuted || tunerMuting;
      inputMuteBtn.classList.toggle('muted', muted);
      inputMuteBtn.textContent = tunerMuting ? 'tuner' : (model.signalMuted ? 'muted' : 'mute');
      inputMuteBtn.title = tunerMuting ? 'Muted by tuner (auto)' : (model.signalMuted ? 'Unmute rig signal' : 'Mute rig signal (out of monitor + mix)');
    }
    refreshSigState();
  }

  // ── signal-path state chip ─────────────────────────────────────────────────
  // The live signal crosses several independent gates before the speakers —
  // the signal fader, the signal mute, the tuner auto-mute, the master mute,
  // the pause brake, and the capture itself. Each exists for a reason, but
  // "why is my rig silent?" historically meant fumbling through panels to find
  // the one that's closed. The header chip names the FIRST closed gate
  // (checked source → output) and one click opens it; if another gate is
  // behind it the chip re-labels and another click opens that one. Hidden
  // while signal flows. Loops/freeze aren't considered — this is about the
  // live instrument path.
  function signalBlocker() {
    if (!looperAudio.isSignalOn()) return { label: 'stopped',
      title: 'The signal transport is stopped — click to press ▶ and start the live signal',
      fix: () => playSignal() };
    if (!(model.signalLevel > 0)) return { label: 'sig 0',
      title: `Signal level is 0 (input capture closed) — click to raise it to ${INPUT_DEFAULT}`,
      fix: () => setInputVol(INPUT_DEFAULT) };
    if (model.signalMuted) return { label: 'sig muted',
      title: 'Rig signal is muted — click to unmute',
      fix: () => setInputMuted(false) };
    if (model.tunerOn && model.tunerMute) return { label: 'tuner',
      title: 'The tuner is auto-muting the signal — click to close the tuner (or set its mute to "thru")',
      fix: () => toggleTuner(false) };
    if (model.rigMuted) return { label: 'rig muted',
      title: 'The rig master is muted — click to unmute',
      fix: () => setRigMuted(false) };
    if (!(model.rigLevel > 0)) return { label: 'rig 0',
      title: 'The rig master level is 0 — click to reset it to 1.0',
      fix: () => setRigLevel(1) };
    if (looperAudio.isRigPaused?.()) return { label: 'paused',
      title: 'Everything is paused — press Space (or the topbar pause button) to resume',
      fix: null };
    if (!looperAudio.getSignal().live) return { label: 'no input',
      title: 'The input capture is not running — click to (re)open it',
      fix: () => { looperAudio.ensureCaptureOpen(model.deviceId).then(refreshSigState).catch(() => {}); } };
    return null;
  }
  function refreshSigState() {
    if (!sigStateBtn) return;
    const b = signalBlocker();
    sigStateBtn.style.display = b ? '' : 'none';
    if (b) { sigStateBtn.textContent = b.label; sigStateBtn.title = b.title; }
  }

  // ── button paint ─────────────────────────────────────────────────────────
  function refreshTransport() {
    const any = hasAnyAudio();
    const playing = looperAudio.anyPlaying();
    const arming = isArming();
    if (btnRecord) {
      btnRecord.classList.toggle('recording', recording || arming);
      btnRecord.textContent = arming ? '◌' : (recording ? '■' : '●');
      btnRecord.title = arming ? 'Counting in — click to cancel'
        : recording ? 'Stop recording'
        : (model.recordNewTrack ? 'Record into a new track (armed takes are kept — see the rec → new prop)'
                                : 'Record into the armed track (replaces its take)');
    }
    if (btnPlay) { btnPlay.classList.toggle('playing', playing); btnPlay.disabled = !any || recording; }
    if (btnStop) btnStop.disabled = !playing;
    if (btnDelete) btnDelete.disabled = !any || recording || arming;
    if (btnRetro) btnRetro.disabled = recording || arming || !(looperAudio.isRetroCapable() && looperAudio.isCapturing());
    refreshLoopHeadToggles();
    refreshSyncBtnVisibility();
    refreshMiniTransport();
  }
  function refreshBufferBtn() {
    if (!bufferBtn) return;
    const on = looperAudio.isBuffering();
    bufferBtn.classList.toggle('active', on);
    bufferBtn.textContent = on ? 'buf ●' : 'buf';
    bufferBtn.title = on
      ? 'Live buffer on — last 40s captured; use “grab” to retro-loop. Click to stop.'
      : 'Live buffer — continuously capture the last 40s so you can retroactively grab a loop of what you just played (pre-fader; works with monitor at 0).';
  }
  function refreshMuteBtn() {
    if (!btnMute) return;
    btnMute.classList.toggle('muted', _muted);
    btnMute.textContent = _muted ? 'mute' : 'live';
    btnMute.title = _muted ? 'Unmute loop output' : 'Mute all loop output (keeps looping in time)';
  }
  function refreshSyncBtnVisibility() {
    if (!btnSync) return;
    btnSync.style.display = (model.syncStrudel && hasAnyAudio()) ? '' : 'none';
  }
  function refreshRigMuteBtn() {
    syncMiniLed('master', !model.rigMuted);
    if (!btnRigMute) return;
    btnRigMute.classList.toggle('muted', model.rigMuted);
    btnRigMute.textContent = model.rigMuted ? 'muted' : 'live';
    btnRigMute.title = model.rigMuted ? 'Unmute rig output (signal + loops)' : 'Mute all rig output (signal + loops)';
  }
  function refreshLooperBtn() {
    if (!btnToggle) return;
    btnToggle.classList.remove('active', 'active-audio');
    const sig = looperAudio.getSignal();
    const sigOut = sig.on && sig.live && !sig.muted && sig.level > 0;
    const loopsOut = looperAudio.anyPlaying() && !_muted;
    const outputting = !model.rigMuted && model.rigLevel > 0 && (sigOut || loopsOut);
    const open = panel?.style.display !== 'none';
    if (open) btnToggle.classList.add('active');
    btnToggle.textContent = outputting ? 'rig ●' : 'rig';
    refreshSigState();
  }

  // ── device picker ────────────────────────────────────────────────────────
  const picker = wirePicker({
    select: inputSelect,
    kind: 'audioinput',
    storeKind: 'looperInput',
    leadingOption: { value: '', label: 'default input' },
    getCurrentId: () => model.deviceId || null,
    onChoose: async (id) => {
      model.deviceId = id || '';
      // The rig input is its own device, independent of the audio-panel mic.
      try { await looperAudio.setInputDevice(model.deviceId); } catch (e) { console.warn('[qualia] rig device switch failed:', e); }
      return model.deviceId;
    },
  });

  // ── panel geometry (drag / resize / persistence) ─────────────────────────
  // The rig remembers TWO geometries: the full station and the mini
  // pedalboard. They're different shapes with different natural homes — the
  // full panel hangs under the topbar, the pedalboard belongs tucked into the
  // bottom-right corner, clear of the params card — so one shared position
  // made every mode switch a re-drag. Each mode persists its own drags and
  // resizes and comes back on reload; entering mini records where the full
  // panel was, then snaps down to the corner.
  const POS_FULL = 'looper', POS_MINI = 'looper.mini';
  const posId = () => (model.mini ? POS_MINI : POS_FULL);
  const MINI_MARGIN = 12;   // gap from the viewport corner when snapping mini
  const moved = { [POS_FULL]: false, [POS_MINI]: false };
  moved[POS_FULL] = restorePanelPos(POS_FULL, panel);
  function reposition() {
    if (!panel || panel.style.display === 'none') return;
    const tb = document.getElementById('topbar');
    if (!tb) return;
    const h = tb.getBoundingClientRect().height;
    panel.style.maxHeight = `calc(100vh - ${h + 24}px)`;
    // Mini always carries an explicit position (snapped or remembered), so the
    // topbar-follow only applies to an un-dragged full panel.
    if (!moved[posId()] && !model.mini) panel.style.top = (h + 8) + 'px';
  }
  // Mini's default home: hard bottom-right. Measured after the view swap, so
  // the pedalboard's natural size is already laid out.
  function snapMiniBottomRight() {
    if (!panel) return;
    panel.style.transform = 'none';
    const r = panel.getBoundingClientRect();
    panel.style.left = `${Math.round(Math.max(4, window.innerWidth  - r.width  - MINI_MARGIN))}px`;
    panel.style.top  = `${Math.round(Math.max(4, window.innerHeight - r.height - MINI_MARGIN))}px`;
  }
  // Put the panel where the mode we just entered left it. Inline width/height
  // are cleared first: the two modes are different shapes, and a full-panel
  // height dragged onto the pedalboard (or vice versa) is never what's wanted.
  function applyModeGeometry() {
    if (!panel) return;
    panel.style.width = ''; panel.style.height = ''; panel.style.minHeight = '';
    const id = posId();
    const restored = restorePanelPos(id, panel);
    moved[id] = restored;
    if (restored) return;
    if (model.mini) {
      snapMiniBottomRight();
      moved[POS_MINI] = true;
      // Re-measure next frame — the pedalboard's final size can land a hair
      // after the swap (wrapping row, freshly-mounted tuner) and a stale
      // measurement would leave it hanging off the corner.
      requestAnimationFrame(() => {
        if (!model.mini) return;
        snapMiniBottomRight();
        savePanelPos(POS_MINI, panel);
      });
    } else {
      // Never dragged in full mode — back to the CSS-centered default.
      panel.style.left = ''; panel.style.top = ''; panel.style.transform = '';
    }
  }
  window.addEventListener('resize', reposition);
  const topbarEl = document.getElementById('topbar');
  if (topbarEl && typeof ResizeObserver !== 'undefined') new ResizeObserver(reposition).observe(topbarEl);
  (() => {
    const header = document.getElementById('looper-header');
    if (!header || !panel) return;
    let dragging = false, dx = 0, dy = 0, pointerId = null;
    const VP_PAD = 4;
    header.addEventListener('pointerdown', (e) => {
      if (e.target.closest('button, input, select, textarea')) return;
      if (e.button !== undefined && e.button !== 0) return;
      const r = panel.getBoundingClientRect();
      if (!moved[posId()]) {
        panel.style.transform = 'none';
        panel.style.left = r.left + 'px';
        panel.style.top  = r.top  + 'px';
        moved[posId()] = true;
      }
      dx = e.clientX - r.left; dy = e.clientY - r.top;
      pointerId = e.pointerId; dragging = true;
      header.classList.add('dragging');
      try { header.setPointerCapture(pointerId); } catch {}
      e.preventDefault();
    });
    header.addEventListener('pointermove', (e) => {
      if (!dragging || e.pointerId !== pointerId) return;
      const r = panel.getBoundingClientRect();
      const maxX = window.innerWidth - r.width - VP_PAD;
      const maxY = window.innerHeight - 32;
      const x = Math.min(Math.max(VP_PAD, e.clientX - dx), Math.max(VP_PAD, maxX));
      const y = Math.min(Math.max(VP_PAD, e.clientY - dy), Math.max(VP_PAD, maxY));
      panel.style.left = x + 'px'; panel.style.top = y + 'px';
    });
    const end = () => {
      if (!dragging) return;
      dragging = false; header.classList.remove('dragging');
      savePanelPos(posId(), panel);
      try { header.releasePointerCapture(pointerId); } catch {}
      pointerId = null;
    };
    header.addEventListener('pointerup', end);
    header.addEventListener('pointercancel', end);
  })();

  // Any-corner/edge resize handles (mirror makeDraggablePanel): materialize a
  // still-centered panel on resize-start so the anchored-edge math works. The
  // id is a thunk so each resize saves under the geometry of the mode in view.
  if (panel) {
    attachPanelResize(posId, panel, { onStart: () => {
      if (moved[posId()]) return;
      const r = panel.getBoundingClientRect();
      panel.style.transform = 'none';
      panel.style.left = r.left + 'px';
      panel.style.top  = r.top + 'px';
      moved[posId()] = true;
    } });
  }

  // ResizeObserver — persist size changes not caught by the resize handles.
  if (panel && typeof ResizeObserver !== 'undefined') {
    let _rDebounce = 0;
    new ResizeObserver(() => {
      if (!moved[posId()] && !panel.style.width) return;
      clearTimeout(_rDebounce);
      _rDebounce = setTimeout(() => savePanelPos(posId(), panel), 300);
    }).observe(panel);
  }

  // "Reset layout" (diagnostics): forget both remembered geometries and snap the
  // rig back to its default home for the mode in view — mini to the bottom-right
  // corner, full centred under the topbar.
  onPanelReset(() => {
    moved[POS_FULL] = false; moved[POS_MINI] = false;
    clearPanelInlineGeometry(panel);
    if (model.mini) applyModeGeometry(); else reposition();
  });

  // ── open / close ─────────────────────────────────────────────────────────
  function open() {
    if (panel) panel.style.display = '';
    _everOpened = true;
    lsSet(PANEL_OPEN_KEY, '1');
    reposition();
    renderSignal();
    if (!rowEls.size) renderTracks();
    if (!propsEl?.children.length) renderProps();
    for (const r of renderers.values()) r.resize();
    try { picker?.populate?.(model.deviceId); } catch {}
    if (inputVolSl) inputVolSl.value = String(model.signalLevel);
    refreshInputMuteBtn();
    // open() is a user gesture, so a getUserMedia prompt is allowed here.
    // Re-open the capture only if the transport was played this session and
    // the capture died underneath it (device lost); a fresh page starts
    // stopped — the header ▶ is the explicit way in. The lookback buffer
    // still resumes on its own (it's pre-fader and silent).
    if (looperAudio.isSignalOn() && !looperAudio.getSignal().live) {
      looperAudio.ensureCaptureOpen(model.deviceId).then(refreshLooperBtn).catch(() => {});
    }
    if (model.bufferOn && !looperAudio.isBuffering()) setBuffer(true);
    refreshBufferBtn();
    refreshChannelsBtn();
    // Restore the strip / tuner subpanels if they were left open.
    if (model.stripOpen) buildStripUI();
    applyStripOpen();
    for (const z of Object.keys(ZONECOLLAPSE_KEYS)) applyZoneCollapse(z);
    applyStripUtil();
    refreshHeadToggles();
    refreshLatencyLoop();
    if (model.tunerOn) {
      buildTunerUI();
      buildTemperamentUI();
      if (tunerEl) tunerEl.style.display = '';
      if (temperEl) temperEl.style.display = '';
      if (!looperAudio.getSignal().live) looperAudio.ensureCaptureOpen(model.deviceId).then(refreshLooperBtn).catch(() => {});
    }
    refreshStripBtn();
    refreshTunerBtn();
    refreshLoopBtn();
    if (rigLoopSection) rigLoopSection.style.display = model.loopOpen ? '' : 'none';
    applyLoopCollapse();
    startScope();
    applyScopesCollapse();
    refreshLooperBtn();
    refreshTransport();
    // Restore mini (pedalboard) mode last — it swaps which view is visible,
    // relocates the strobe tuner, restores that mode's window geometry, and
    // re-runs syncScopeLoop to right-size the rAF.
    applyMiniMode(model.mini, { initial: true });
    applyGhost(model.ghost);
    startBufRateTick();
  }
  function close() {
    if (panel) panel.style.display = 'none';
    lsSet(PANEL_OPEN_KEY, '0');
    stopScope();
    stopBufRateTick();
    refreshLooperBtn();
  }

  // ── wire buttons ─────────────────────────────────────────────────────────
  if (btnToggle) btnToggle.addEventListener('click', () => {
    if (!panel) return;
    if (panel.style.display === 'none') open(); else close();
  });
  if (btnClose)  btnClose.addEventListener('click', close);
  if (btnRecord) btnRecord.addEventListener('click', () => { recording ? stopRecording() : startRecording(); });
  if (btnRetro)  btnRetro.addEventListener('click', () => { doRetroGrab(); });
  if (bufferBtn) bufferBtn.addEventListener('click', () => { setBuffer(!model.bufferOn); });
  if (btnChannels) btnChannels.addEventListener('click', () => {
    const i = CHANNEL_MODES.indexOf(model.channels);
    setChannels(CHANNEL_MODES[(i + 1) % CHANNEL_MODES.length]);
  });
  if (ifaceDbuEl) {
    ifaceDbuEl.addEventListener('change', () => setInterfaceDbu(ifaceDbuEl.value));
    // Typing in the field must not reach the page's global key shortcuts.
    ifaceDbuEl.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Enter') ifaceDbuEl.blur(); });
  }
  if (senseBtn) senseBtn.addEventListener('click', () => setPedalSense({ on: !looperAudio.getPedalSense().on }));
  if (senseCalBtn) senseCalBtn.addEventListener('click', () => {
    const s = looperAudio.getPedalSense();
    if (!s.on) { showRigToast('pedal sense is off — press "sense off" to turn it on, then cal'); return; }
    if (!s.running) { showRigToast(`pedal sense: ${s.note || 'not running'}`); return; }
    if (looperAudio.calibratePedalSense()) setPedalSense({});   // persist the new ref
    else showRigToast('pedal sense: no pilot tone is coming back — check the patch and the out / in numbers');
  });
  for (const [el, key] of [[senseOutEl, 'out'], [senseInEl, 'in'], [senseFreqEl, 'freq'], [senseLevelEl, 'level']]) {
    if (!el) continue;
    el.addEventListener('change', () => setPedalSense({ [key]: el.value }));
    el.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Enter') el.blur(); });
  }
  if (btnMini)   btnMini.addEventListener('click', () => { toggleMini(); });
  if (btnGhost)  btnGhost.addEventListener('click', () => { toggleGhost(); });
  if (btnStrip)  btnStrip.addEventListener('click', () => { toggleStrip(); });
  if (btnStripCollapse) btnStripCollapse.addEventListener('click', () => { toggleStripFold(); });
  if (btnStripUtil) btnStripUtil.addEventListener('click', () => { toggleStripUtil(); });
  if (btnStripReset) btnStripReset.addEventListener('click', () => { resetStrip(); });
  if (btnLoop) btnLoop.addEventListener('click', () => { toggleLoop(); });
  if (btnLoopCollapse) btnLoopCollapse.addEventListener('click', () => { toggleLoopCollapse(); });
  if (btnScopeCollapse) btnScopeCollapse.addEventListener('click', () => { toggleScopesCollapse(); });
  for (const z of Object.keys(zoneChevrons)) zoneChevrons[z]?.addEventListener('click', () => toggleZoneCollapse(z));
  // The section NAME is a click target too — a bigger tap target than the
  // chevron alone (buttons inside the subheads keep their own handlers).
  const wireSubtitleToggle = (sectionEl, fn) => {
    sectionEl?.querySelector(':scope > .rig-subhead > .sp-subtitle')?.addEventListener('click', fn);
  };
  wireSubtitleToggle(rigSignalEl, toggleScopesCollapse);
  wireSubtitleToggle(stripHeadSection, toggleStripFold);
  wireSubtitleToggle(zoneSections.drive, () => toggleZoneCollapse('drive'));
  wireSubtitleToggle(zoneSections.tone,  () => toggleZoneCollapse('tone'));
  wireSubtitleToggle(zoneSections.space, () => toggleZoneCollapse('space'));
  wireSubtitleToggle(zoneSections.util,  toggleStripUtil);
  wireSubtitleToggle(rigLoopSection, toggleLoopCollapse);
  if (btnTuner)  btnTuner.addEventListener('click', () => { toggleTuner(); });
  if (btnFreeze) btnFreeze.addEventListener('click', () => { toggleFreeze(); });
  if (btnPlay)   btnPlay.addEventListener('click', () => { playAll(); });
  if (btnStop)   btnStop.addEventListener('click', () => { stop(); });
  if (btnMute)   btnMute.addEventListener('click', () => { setMuted(!_muted); });
  if (btnSync)   btnSync.addEventListener('click', () => { realign(); });
  // The header trash wipes every loop, and there is no undo — so it takes two
  // taps: the first arms it for a few seconds, the second clears. (Not a
  // confirm() dialog: that would freeze the stage while it is up.)
  if (btnDelete) {
    const idleText = btnDelete.textContent, idleTitle = btnDelete.title;
    let armTimer = 0;
    const disarm = () => {
      clearTimeout(armTimer); armTimer = 0;
      btnDelete.classList.remove('confirming');
      btnDelete.textContent = idleText; btnDelete.title = idleTitle;
    };
    btnDelete.addEventListener('click', () => {
      if (armTimer) { disarm(); clearAll(); return; }
      btnDelete.classList.add('confirming');
      btnDelete.textContent = 'clear all?';
      btnDelete.title = 'Tap again to clear every loop';
      setStatus('tap again to clear every loop');
      armTimer = setTimeout(disarm, 3000);
    });
    btnDelete.addEventListener('blur', () => { if (armTimer) disarm(); });
  }
  if (elGain) {
    elGain.value = String(model.master);
    elGain.addEventListener('input', () => setMaster(elGain.value));
  }
  if (btnRigPlay) { btnRigPlay.addEventListener('click', () => { playSignal(); }); refreshRigTransport(); }
  if (btnRigStop) btnRigStop.addEventListener('click', () => { stopRig(); });
  if (btnRigMute) { btnRigMute.addEventListener('click', () => setRigMuted(!model.rigMuted)); refreshRigMuteBtn(); }
  if (rigMasterGain) {
    rigMasterGain.value = String(model.rigLevel);
    rigMasterGain.addEventListener('input', () => setRigLevel(+rigMasterGain.value));
  }

  // Repaint topbar/state when audio.js flips the looper / rig source on/off.
  audio?.onChange?.(() => refreshLooperBtn());
  // …and when the rig's own liveness changes. The capture graph can exist while
  // its AudioContext is still suspended (auto-boot restores the panel before the
  // page has any user activation — see audio-unlock.js), so "live" only flips
  // once the context is genuinely rendering. Without this the topbar would
  // freeze on whatever it painted at boot.
  looperAudio.onLiveChange?.(() => { refreshLooperBtn(); refreshInputMuteBtn(); });
  // Signal-path chip: each click opens the currently-named gate (the refresh
  // then names the next closed one, if any).
  if (sigStateBtn) sigStateBtn.addEventListener('click', () => { signalBlocker()?.fix?.(); refreshSigState(); });
  syncStrudel?.onReadyChange?.(() => refreshSyncStatus());

  // Seed with one empty armed track (Phase 5 restores persisted tracks here).
  model.tracks.push(makeTrack());
  model.armedTrackId = model.tracks[0].id;

  // Initial paint even while hidden so first open() shows content immediately.
  renderSignal();           // build the rig signal controls up front
  buildScopeGain();         // scope display-gain magnifier
  buildHeadToggles();       // collapsed-section header toggle rows
  buildLoopHeadToggles();   // record-arm modes in the loop bar
  if (propsEl) renderProps();
  if (tracksEl) renderTracks();
  refreshMuteBtn();
  refreshBufferBtn();
  refreshChannelsBtn();
  refreshIfaceDbu();
  refreshStripBtn();
  refreshTunerBtn();
  refreshLoopBtn();
  if (!model.loopOpen && rigLoopSection) rigLoopSection.style.display = 'none';
  refreshTransport();
  refreshLooperBtn();
  refreshSyncBtnVisibility();

  if (wasOpenLastSession) open();

  // Restore persisted loops (async). Replaces the seeded empty track if any
  // saved loops are found; otherwise the seeded empty armed track stays.
  restoreFromStore();
  // Restore a persisted cab IR + neural amp model (async; applied to the strip
  // on next capture open).
  restoreCabIR();
  restoreAmp();

  // perFrame is a no-op: each renderer self-drives its own rAF while
  // recording/playing. Exposed for symmetry with the sequencer's page-init hook.
  function perFrame() {}

  return {
    open, close,
    isOpen: () => panel?.style.display !== 'none',
    hasBeenOpened: () => _everOpened,
    isPlaying: () => looperAudio.anyPlaying(),
    isRecording: () => recording,
    // Free-run record arming — the ● countdown and the first-note IN point.
    // The tether's single rec button and its mode chips ride these.
    isArming,
    startRecording, stopRecording,
    cancelArming: () => cancelArming('record cancelled'),
    getRecordArm: () => ({ delaySec: model.recDelaySec, countIn: !!model.recCountIn, transient: !!model.recTransient, free: !syncOn() }),
    setRecordArm({ delaySec, countIn, transient } = {}) {
      if (delaySec !== undefined) setRecDelay(delaySec);
      if (countIn !== undefined) setRecCountIn(countIn);
      if (transient !== undefined) setRecTransient(transient);
    },
    cycleRecordDelay() {
      const i = REC_DELAY_STEPS.indexOf(model.recDelaySec);
      setRecDelay(REC_DELAY_STEPS[(i < 0 ? 1 : i + 1) % REC_DELAY_STEPS.length]);
    },
    toggleRecordTransient() { setRecTransient(!model.recTransient); },
    // Clean input pitch in Hz (−1 = none) for the audio.pitch* channels.
    getInputPitchHz: () => looperAudio.getInputPitchHz(),
    // Freeze / infinite-sustain STACK — for the panel buttons, hotkeys, MIDI.
    toggleFreeze,                                  // = grab / push a layer
    freezePush, freezePop, freezeRegrab, freezeClear,
    isFrozen: () => looperAudio.isFrozen(),
    freezeDepth: () => looperAudio.freezeDepth(),
    // Pause gate for the freeze drone — page-init's pause brakes it with the
    // loops/transports, then restores it (stack intact) on resume.
    setFreezePaused: (on) => looperAudio.setFreezePaused(on),
    // Master-pause brake for the WHOLE rig. Everything audible in the rig
    // panel — the live instrument monitor, the loop bus, the freeze stack, the
    // record count-in — sums at the rig master, so gating it there is one
    // move that can't miss a path. A pending count-in and a running take stop
    // too: nothing should keep capturing behind a paused transport. The
    // performer's own mute/level and the freeze stack survive untouched, so
    // unpausing brings the rig back exactly as it was.
    setRigPaused(on) {
      const paused = !!on;
      if (paused) {
        cancelArming('paused');
        if (recording) stopRecording();
      }
      looperAudio.setRigPaused(paused);
      looperAudio.setFreezePaused(paused);
      refreshLooperBtn();
    },
    isRigPaused: () => looperAudio.isRigPaused(),
    play: playAll, stop,
    // Signal transport — the live-instrument path, distinct from the loop
    // transport above. For hotkeys / MIDI / the code API. stopRig is the rig
    // header's ■: signal + loops + freeze stack + a running take, all stopped.
    playSignal, stopSignal, stopRig,
    isSignalOn: () => looperAudio.isSignalOn(),
    // Tone presets (amp + eq + cab as one) — for the code API / MIDI.
    applyTone: (nameOrId) => {
      const e = getToneByName(nameOrId) || getToneById(nameOrId);
      if (e) applyTonePreset(e);
      return !!e;
    },
    saveTone: (name) => saveTonePreset(name)?.name || '',
    listTones: () => loadTones().map((e) => e.name),
    // Wipe every recorded take (same code path as the 🗑 button). The qualem
    // "new" reset calls this so a clean slate really is one.
    clearLoops: clearAll,
    perFrame,
    getConfig, setConfig,
    collectAssets, installAssets,
    // ── Mixer surface — rig master (= rig signal + loops) ──────────────────
    setRigLevel, setRigMuted, setRigLimiter,
    /** Set-level fade multiplier (fade.js) — native ramp, not persisted. */
    fadeTo: (scale, seconds) => looperAudio.fadeTo(scale, seconds),
    nudgeRigLevel(delta) { setRigLevel((model.rigLevel ?? 1) + delta); },
    getRig: () => ({ level: model.rigLevel, muted: model.rigMuted, limiter: model.rigLimiter }),
    // Live limiter gain reduction (dB) — feeds the mixer's rig GR meter.
    getRigReductionDb: () => looperAudio.getRigReductionDb?.() ?? 0,
    onMixChange,
    dispose: () => { hideCtxMenu(); stopScope(); if (_latTimer) { clearInterval(_latTimer); _latTimer = null; clearInterval(_ampInTimer); _ampInTimer = null; } looperAudio.dispose(); for (const r of renderers.values()) r.dispose(); renderers.clear(); },

    // ── Hotkey / MIDI helpers ──────────────────────────────────────────────
    toggleStripStage(stageId) {
      if (!model.strip[stageId]) return;
      const on = !model.strip[stageId].on;
      stripToggle(stageId, on);
    },
    // Read-side of the toggles above — the tether remote's cstate snapshot
    // lights its earth/metal/spring/delay/reverb/tuner pads from these.
    isStripStageOn: (stageId) => !!model.strip[stageId]?.on,
    isTunerOn: () => !!model.tunerOn,
    // ── code tracks (Strudel track() / ._wave() / ._rigscope() — looper-strudel.js) ──
    code: {
      info: (ref) => trackInfo(trackByRef(ref)),
      list: () => model.tracks.filter(t => t.buffer || t.code).map(trackInfo),
      busy: codeBusy,
      capturing: () => (_capture ? { name: _capture.name, sig: _capture.sig, phase: _capture.phase } : null),
      capture: codeCapture,
      play: codePlay,
      release: codeRelease,
      clear: codeClear,
      rename: codeRename,
      handover: codeHandover,
      playAtBoundary: codePlayAtBoundary,
      setMode: codeSetMode,
      exportTake: codeExportTake,
      clock: strudelClock,
      onChange: (fn) => { _codeListeners.add(fn); return () => _codeListeners.delete(fn); },
      view: codeView,
      recordView: codeRecordView,
      state: codeState,
    },
    getScopeAnalyser,
    // Tuner hotkey / pad / MIDI: brings the tuner up even with the rig hidden.
    // Rig hidden → open it (in whatever full/mini view it was left in) with the
    // tuner ON, never toggling it off unseen; rig visible → plain toggle.
    showTuner() {
      if (!panel) return;
      if (panel.style.display === 'none') {
        open();
        if (!model.tunerOn) toggleTuner(true);
      } else {
        toggleTuner();
      }
    },
    setStripParam(stageId, paramId, value) {
      if (!model.strip[stageId]) return;
      stripSet(stageId, paramId, value);
    },
    nudgeStripParam(stageId, paramId, delta) {
      if (!model.strip[stageId]) return;
      const cur = model.strip[stageId][paramId] ?? 0;
      stripSet(stageId, paramId, Math.max(0, Math.min(1, cur + delta)));
    },
    setSignalLevel(level) {
      const v = Math.max(0, Math.min(1, level));
      model.signalLevel = v;
      lsSet(SIGLEVEL_KEY, String(v));
      looperAudio.setSignalLevel(v, model.deviceId).then(refreshLooperBtn).catch(() => {});
      if (inputVolSl) inputVolSl.value = String(v);
    },
    nudgeSignalLevel(delta) {
      const next = Math.max(0, Math.min(1, model.signalLevel + delta));
      model.signalLevel = next;
      lsSet(SIGLEVEL_KEY, String(next));
      looperAudio.setSignalLevel(next, model.deviceId).then(refreshLooperBtn).catch(() => {});
      if (inputVolSl) inputVolSl.value = String(next);
    },
    toggleRigMute() { setRigMuted(!model.rigMuted); },
  };
}
