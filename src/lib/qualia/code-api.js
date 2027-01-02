// The qualia code API — the live-coding control surface for the whole
// instrument.
//
// Two layers, one install:
//
//   1. `globalThis.qualia` — a structured control object covering quales,
//      params/presets, top-level effects (overlay/glitches/logo/cam-walk),
//      transport-level visuals (phase/cycle/transition), camera + pose,
//      audience entanglement, and the audio engines (mixer, strudel,
//      sequencer, looper/rig, vox). strudel-hydra.js CREATES the object
//      (setParam/getField + editor knobs); page-init extends it with a few
//      perf setters; this module merges the full surface on top. Existing
//      keys are never clobbered — back-compat with every pattern that
//      already calls `qualia.setParam(...)`.
//
//   2. Strudel-side pattern functions (`quale`, `qset`, `qpreset`,
//      `qphase`, `qglitch`, `qtext`, `qcall`, `qtrig`) — registered through
//      Strudel's own `register()` once the @strudel/repl bundle's
//      evalScope globals appear, so they're first-class Pattern citizens:
//      they mini-notate, chain, and respect `.slow()/.fast()/.euclid()`
//      like any stock function. Control lanes are silent (dominant
//      onTrigger) and are meant to ride inside `stack(...)` next to the
//      audio; `qtrig` is the non-dominant variant for hanging visual
//      side-effects off a sounding pattern.
//
// Getter/setter convention: one function per knob — call with no args to
// read, with a value to write (the applied value is returned either way).
// That keeps live-code terse: `qualia.cam.walk(true)`, `qualia.zen()`.
// Scalar knobs are additionally PATTERNABLE: handed a Strudel Pattern
// instead of a value they return a silent control lane — see the patterned-
// knobs block below the helpers.
//
// Everything here is a trusted-performer surface (same posture as
// setParam): values are clamped by the receiving engines, not validated
// here, and failures degrade to console warnings — a live set must never
// throw out of a pattern callback.

import { THEMES, getTheme, setTheme, cycleTheme, readKnobs } from './theme.js';
import { CHANNEL_IDS } from './modulation.js';
import { AUDIO_PRESET_NAMES, loadFxUserPresets, saveFxUserPreset, loadFxParams, saveFxParams } from './presets.js';
import { knownNames, refreshNames, matchName } from './fx/shade/store.js';
import * as qualemStore from './qualem.js';
import { getRotation, setRotation, getMirror, setMirror } from './video.js';
import { QUALIA_FUNCTIONS, filterFunctions, groupByCategory } from './strudel-reference.js';
import { getBool, setBool } from './prefs.js';
import { makeViz } from './viz-opts.js';
import { installLooperBindings } from './looper-strudel.js';
import { makePalette } from './code-palette.js';
import { makeKit } from './code-kit.js';
import { makeScales } from './code-scales.js';
import { createCodeMode } from './code-mode.js';
import { createStagePrint, formatPrint } from './stage-print.js';
import { COLLECTIONS, GENRES, GENRE_DESCS, getActiveCollectionId, setActiveCollectionId } from './samples-manifest.js';
import {
  parseRoot, parseEdoSpec, parseRatio, parseTuneSpec,
  edoFreq, centsFactor, scaleDegree, jiRetune, noteNameToMidi,
} from './microtonal.js';

// Do pattern lanes switch off the hands-off timer they'd otherwise fight?
// Persisted, default on — see the auto-yield note down in the bindings. Cached
// in a module local because every lane hap reads it: localStorage.getItem is
// sync main-thread I/O and a `.segment(16)` lane would hit it 16×/cycle.
const AUTO_YIELD_KEY = 'voidstar.qualia.autoYield';
let _autoYield = getBool(AUTO_YIELD_KEY, true);

/** No-throw wrapper for engine calls made from pattern callbacks. */
function safe(fn, fallback = null) {
  try { return fn(); } catch (e) { qwarn('[qualia] code api:', e); return fallback; }
}

// The stage console (stage-print.js) — what qlog()/qualia.log()/.qlog()
// print, shown on the stage instead of only in devtools. Module-level so the
// pattern bindings below can reach it; null until installCodeApi runs (or
// with no DOM).
let _stagePrint = null;

/** console.warn that ALSO prints on the stage console. For warnings a
 *  performer's own call caused (unknown quale, no such shade, …) — the ones
 *  worth reading without devtools open. */
function qwarn(...args) {
  console.warn(...args);
  try { _stagePrint?.print('warn', args); } catch {}
}

// ── Patterned knobs ───────────────────────────────────────────────────────
// Inside the Strudel editor, double-quoted strings mini-notate into Pattern
// objects before the call even happens (stock Strudel transpilation — single
// quotes stay plain strings). So `qualia.cam.walk("<0 1>/4")` reaches the
// knob as a Pattern, and every scalar knob built on gs/gsBool detects that
// and, instead of writing once, returns a SILENT CONTROL LANE that drives
// the knob per event at its audible time — stack it next to the audio
// exactly like quale()/qset(). Signals work too:
// `qualia.pose.scale(sine.range(.5, 1).segment(8))`.
//
// A knob lane never claims an auto timer (none of these knobs are ones
// auto-cycle/auto-phase write), and like every lane it only fires while the
// evaluated pattern queries it — as a bare top-level statement it's inert.
// Imperative calls (booleans, numbers, single-quoted strings) are unchanged.

/** Duck-typed Pattern check — instanceof is fragile against the CDN bundle. */
function isPattern(v) {
  return !!v && typeof v === 'object'
    && typeof v.onTrigger === 'function' && typeof v.queryArc === 'function';
}

/** Mini-notation-friendly boolean: numbers > 0 are on; the words
 *  off/false/0 (and empty) are off, anything else stringy is on. */
function patBool(v) {
  if (typeof v === 'number') return v > 0;
  if (typeof v === 'string') return !(v === '' || v === '0' || v === 'off' || v === 'false');
  return !!v;
}

/** Silent control lane calling `apply(value)` per event at audible time. */
function knobLane(pat, apply) {
  return pat.onTrigger(
    (...args) => atAudibleTime(args, (hap) => safe(() => apply(laneValue(hap)))),
    true);
}

/** get/set combinator: fn() reads, fn(v) writes-then-reads, fn(pattern)
 *  returns a lane writing per event. */
function gs(get, set) {
  return (v) => {
    if (v === undefined) return get();
    if (isPattern(v)) return knobLane(v, set);
    set(v);
    return get();
  };
}

/** Boolean get/set: accepts any truthy/falsy write, or a pattern of them. */
function gsBool(get, set) {
  return (on) => {
    if (on === undefined) return !!get();
    if (isPattern(on)) return knobLane(on, (v) => set(patBool(v)));
    set(!!on);
    return !!get();
  };
}

/**
 * Resolve an auto-timer period argument. Numbers are seconds (0 = off);
 * `false` is off; `true` resumes the remembered dwell — the same value the
 * topbar toggle turns back on to — so undoing an auto-yield (or any
 * `autoCycle(0)`) is one call and doesn't need the performer to remember what
 * the dwell was.
 */
function autoSeconds(v, dwell) {
  if (v === true)  return dwell();
  if (v === false) return 0;
  return Math.max(0, +v || 0);
}

// A theme token's COMPUTED colour. Tokens can be color-mix()/var() chains, so
// let the browser resolve them on a hidden probe instead of reading the raw
// custom-property text.
let _colorProbe = null;
function computedColor(token) {
  try {
    if (!_colorProbe) {
      _colorProbe = document.createElement('span');
      _colorProbe.style.display = 'none';
      document.documentElement.appendChild(_colorProbe);
    }
    _colorProbe.style.color = '';
    _colorProbe.style.color = `var(${token})`;
    return getComputedStyle(_colorProbe).color;
  } catch { return ''; }
}

// Width available to Strudel's inline widgets: they mount as block widgets in
// the editor's .cm-content, so it's the visible scroller minus the gutter and
// the content padding — not the window. Lines don't wrap, so .cm-content can
// be wider than what's on screen; measure the scroller instead. Falls back to
// the window when no editor is mounted (or it's hidden).
function editorPanelWidth() {
  try {
    for (const ed of document.querySelectorAll('strudel-editor')) {
      // <strudel-editor> (1.3.0) renders nothing inside itself: it inserts the
      // CodeMirror container as its next SIBLING. Look there (its parent) as
      // well as in the element / a shadow root, should a later bundle move it.
      for (const root of [ed.shadowRoot, ed, ed.parentElement]) {
        const scroller = root?.querySelector('.cm-scroller');
        if (!scroller || !scroller.clientWidth) continue;
        const gutters = root.querySelector('.cm-gutters');
        const content = root.querySelector('.cm-content');
        let w = scroller.clientWidth - (gutters?.offsetWidth || 0);
        if (content) {
          const cs = getComputedStyle(content);
          w -= (parseFloat(cs.paddingLeft) || 0) + (parseFloat(cs.paddingRight) || 0);
        }
        if (w > 0) return Math.floor(w);
      }
    }
  } catch {}
  return globalThis.innerWidth || 0;
}

/** Shallow-copy a config get/patch pair: fn() snapshots, fn(patch) merges. */
function gsConfig(get, patch) {
  return (cfg) => {
    if (cfg && typeof cfg === 'object') patch(cfg);
    return { ...get() };
  };
}

/**
 * Merge the full code API into `globalThis.qualia` and start watching for
 * the Strudel globals so the pattern functions register themselves.
 *
 * @param {Object} deps  Engine handles + page-scope helpers from page-init.
 * @returns the merged api object (also on globalThis.qualia).
 */
export function installCodeApi(deps) {
  const {
    core, mesh, strudel, audio, sequencer, looper, vocoder, harmonizer, modem, filePlayer,
    pose, overlay, camWalk, logoMark, fader, echoCtl, page,
  } = deps;

  // ── Stage console ─────────────────────────────────────────────────────────
  // qlog(...) / qualia.log(...) print on the stage (stage-print.js) and to
  // devtools. Returns its first argument so it can wrap a value inline.
  try { if (typeof document !== 'undefined') _stagePrint = createStagePrint(); }
  catch (e) { console.warn('[qualia] stage console unavailable:', e); }
  // Devtools gets the raw values (inspectable), except Strudel patterns —
  // a mini-notated "hello" would log as an opaque object — which go as text.
  const printer = (kind, consoleFn) => (...args) => {
    consoleFn('[qlog]', ...args.map((a) => (isPattern(a) ? formatPrint([a]) : a)));
    _stagePrint?.print(kind, args);
    return args[0];
  };
  const log = printer('log', console.log);
  log.warn = printer('warn', console.warn);
  log.error = printer('error', console.error);
  log.clear = () => { _stagePrint?.clear(); };
  /** Seconds before a printed line fades (0 = never). Persisted. */
  log.fade = gs(() => _stagePrint?.getFade() ?? 0, (sec) => _stagePrint?.setFade(sec));
  /** Mirror Strudel's own pat.log() / pat.logValues() onto the stage. Persisted. */
  log.strudel = gsBool(() => !!_stagePrint?.isMirror(), (on) => _stagePrint?.setMirror(on));

  // ── Quale resolution ──────────────────────────────────────────────────────
  // Live-coders type names, not exact ids. Resolve exact id → exact name →
  // case-insensitive id/name → unique prefix. Null (with a warning listing
  // valid ids) when nothing matches — a typo mid-set should fizzle, not throw.
  function resolveQualeId(q) {
    if (typeof q !== 'string' || !q.trim()) return null;
    const want = q.trim();
    const exact = mesh.get(want);          // also follows retired-id aliases
    if (exact) return exact.id;
    const mods = mesh.list();
    const lower = want.toLowerCase();
    const byName = mods.find(m => m.name.toLowerCase() === lower)
                || mods.find(m => m.id.toLowerCase() === lower);
    if (byName) return byName.id;
    const prefixed = mods.filter(m =>
      m.id.toLowerCase().startsWith(lower) || m.name.toLowerCase().startsWith(lower));
    if (prefixed.length === 1) return prefixed[0].id;
    qwarn(`[qualia] unknown quale "${q}" — try one of:`, mesh.ids().join(', '));
    return null;
  }

  function setQuale(q) {
    const id = resolveQualeId(q);
    if (!id) return null;
    if (id !== core.activeId()) {
      // Same path as the topbar select: honor the scene transition style and
      // the cycle-boundary quantize setting so code-driven switches land like
      // UI-driven ones.
      page.applySceneChange(() => {
        core.setActive(id).catch(err => console.error('[qualia] code api setActive failed:', err));
      });
    }
    return id;
  }

  // ── Shade fragments by name ──────────────────────────────────────────────
  // qualia.shade('supernova') / qshade("<supernova sk8>"): put a saved shade
  // fragment on stage, switching to the shade quale first if another is up.
  // The name is fuzzy (see matchName). With shade off stage the name goes into
  // its saved params, which the quale reads as it starts, so the switch and
  // the fragment land together instead of the last fragment flashing first.
  refreshNames().catch(() => {});
  const SHADE = 'shade';
  function currentFragment() {
    if (core.activeId() === SHADE) return core.field.params.fragment ?? '';
    return loadFxParams(SHADE)?.fragment ?? '';
  }
  // `stage`: also switch to the shade quale if another is up (qualia.shade);
  // without it (the qshade lane) the name only waits in shade's params for
  // the next time shade comes up, so a quale() lane keeps the stage.
  function setShade(q, stage = true) {
    const names = knownNames();
    const name = matchName(names, q);
    if (name === null) {
      qwarn(`[qualia] no shade fragment "${q}" — saved:`, names.length ? names.join(', ') : '(none yet)');
      return null;
    }
    if (core.activeId() === SHADE) {
      if ((core.field.params.fragment ?? '') !== name) core.setParam(SHADE, 'fragment', name);
    } else {
      const saved = loadFxParams(SHADE) || {};
      if (saved.fragment !== name) saveFxParams(SHADE, { ...saved, fragment: name });
      if (stage && setQuale(SHADE) === null) return null;
    }
    return name;
  }

  function setActiveParam(name, value) {
    const fxId = core.activeId();
    if (!fxId) return false;
    return core.setParam(fxId, name, value);
  }

  // Memo for api.phaseParams() — a dense `qset` lane asks on every hap, and the
  // answer only changes when the active quale does.
  let _phaseParams = { id: null, ids: [] };

  // ── The api object ────────────────────────────────────────────────────────
  const api = {
    /** Print values on the stage console (and devtools): qualia.log(qualia.shades()).
     *  .warn/.error color the line; .clear() wipes it; .fade(sec) / .strudel(on). */
    log,
    // — Strudel widget sizing —
    /** Options for _scope/_pianoroll/_punchcard/_spectrum/…: the Strudel
     *  editor panel's width, 1/10 of the window height. viz('tall') / viz(.25) / viz(120) pick the
     *  height; viz({…}) merges extra widget options. Also a bare global `viz`. */
    viz: makeViz(() => ({
      width: editorPanelWidth(),
      height: globalThis.innerHeight || 0,
      dpr: globalThis.devicePixelRatio || 1,
    })),
    /** Theme colours as '#rrggbb' (read on each eval): palette.accent/cyan/
     *  pink/green/amber/text/muted/dim/bg/…, palette.cycle() → '<#a #b …>',
     *  palette.arc(t) along the theme's hue arc, palette.rgb(name) → 0..1
     *  for Hydra. Also a bare global `palette`. */
    palette: makePalette({ color: computedColor, knobs: readKnobs }),
    /** Sample bank names: kit.sig.metal → 'sigmetal', kit.ab('metal'),
     *  kit.tour(), kit.ls() cheatsheet, kit.use('v0') to switch the active
     *  collection, kit.voices / genres / collections. Also a bare global `kit`. */
    kit: makeKit({ collections: COLLECTIONS, genres: GENRES, active: getActiveCollectionId, setActive: setActiveCollectionId, genreDescs: GENRE_DESCS }),
    /** Named modes for .edoscale(): scales.edo31.major → '31:c4:0 5 10 13 18
     *  23 28', scales.at('mohajira', 'd3') re-roots one, scales.steel.e9 /
     *  .fret('e9', 3) are pedal steel strings, scales.ls() the cheatsheet.
     *  Also a bare global `scales`. */
    scales: makeScales(),

    // — quales —
    /** List registered quales as [{id, name}] in dropdown order. */
    quales: () => mesh.list().map(m => ({ id: m.id, name: m.name })),
    /** Active quale id; pass an id/name (fuzzy) to switch. `null` → the null quale. */
    quale: (q) => (q === undefined ? core.activeId() : setQuale(q === null ? 'null' : q)),
    nextQuale: () => { page.qualeStep(+1); return core.activeId(); },
    prevQuale: () => { page.qualeStep(-1); return core.activeId(); },
    /** Blank the fx layer (switch to the null quale). Hydra + overlay stay live. */
    nullQuale: () => setQuale('null'),
    /** Saved shade fragments' names (the library, sorted). */
    shades: () => knownNames(),
    /** The shade fragment on stage ('' = the built-in); pass a name (fuzzy) to
     *  put that one on stage, switching to the shade quale if needed.
     *  Resolves to the library name, or null when none fits. `{ stage: false }`
     *  only picks the fragment (what the qshade lane does): shade shows it
     *  when it next comes up, and the quale on stage is left alone. */
    shade: (q, opts) => (q === undefined ? currentFragment() : setShade(q === null ? '' : q, opts?.stage !== false)),
    randomQuale: () => {
      // autoPick:false quales (null) don't come up on a random roll.
      const ids = mesh.list()
        .filter(m => m.autoPick !== false && m.id !== core.activeId())
        .map(m => m.id);
      return ids.length ? setQuale(ids[(Math.random() * ids.length) | 0]) : core.activeId();
    },

    // — params on the ACTIVE quale —
    /** Param specs for the active (or named) quale: [{id,label,type,...}]. */
    params: (fxId) => {
      const mod = mesh.get(fxId || core.activeId() || '');
      return mod ? mod.params.map(p => ({ ...p })) : [];
    },
    /** set('thickness', 0.7) or set({thickness: 0.7, palette: 'cyan'}). */
    set: (name, value) => {
      if (name && typeof name === 'object') {
        let ok = true;
        for (const [k, v] of Object.entries(name)) ok = setActiveParam(k, v) && ok;
        return ok;
      }
      return setActiveParam(name, value);
    },
    /** Live RESOLVED param value(s) — base ⊕ modulators, as the fx sees them. */
    get: (name) => (name === undefined ? { ...core.field.params } : core.field.params[name]),

    // — presets (factory + user) on the active quale —
    /** preset() lists {factory, user} names; preset(name) applies one. */
    preset: (name) => {
      const fxId = core.activeId();
      if (!fxId) return null;
      if (name === undefined) {
        return {
          factory: Object.keys(mesh.get(fxId)?.presets || {}),
          user:    Object.keys(loadFxUserPresets(fxId)),
        };
      }
      if (core.applyFxPreset(name)) return name;
      const user = loadFxUserPresets(fxId)[name];
      if (user) {
        for (const [k, v] of Object.entries(user)) core.setParam(fxId, k, v);
        return name;
      }
      qwarn(`[qualia] unknown preset "${name}" for ${fxId}`);
      return null;
    },
    /** Save the active quale's current base params as a user preset. */
    savePreset: (name) => {
      const fxId = core.activeId();
      if (!fxId || !name) return null;
      saveFxUserPreset(fxId, String(name), core.getBaseParams());
      return String(name);
    },

    // — phase / cycle / transitions —
    /** Step the active quale's phase (dir ±1). True if a step landed — false
     *  when the active quale declares no phases (or all of them are pooled
     *  out), which is what the qphase lane's auto-yield keys off. */
    phase: (dir = 1) => !!page.phaseShift(dir >= 0 ? +1 : -1),
    /** autoPhase() → {seconds, style}; autoPhase(10, 'random') sets both.
     *  0/false = off, true = resume the remembered dwell. */
    autoPhase: (seconds, style) => {
      if (seconds !== undefined) page.setPhasePeriod(autoSeconds(seconds, page.getPhaseDwell));
      if (style !== undefined) page.setPhaseStyle(style);
      return { seconds: page.getPhasePeriod(), style: page.getPhaseStyle() };
    },
    /** autoCycle() → {seconds, style}; autoCycle(30, 'random') sets both.
     *  0/false = off, true = resume the remembered dwell. */
    autoCycle: (seconds, style) => {
      if (seconds !== undefined) page.setCyclePeriod(autoSeconds(seconds, page.getCycleDwell));
      if (style !== undefined) page.setCycleStyle(style);
      return { seconds: page.getCyclePeriod(), style: page.getCycleStyle() };
    },
    /** Do pattern lanes switch off the timer they'd fight? Default true;
     *  `autoYield(false)` lets both run (the old behaviour). */
    autoYield: gsBool(() => _autoYield, (on) => { _autoYield = on; setBool(AUTO_YIELD_KEY, on); }),
    /** Param ids the active quale's auto-phase steps write — i.e. the params a
     *  `qset` lane would end up fighting auto-phase over. Empty when the quale
     *  declares no phases. Cached per quale; treat the array as read-only. */
    phaseParams: () => {
      const id = core.activeId() || '';
      if (_phaseParams.id !== id) {
        const steps = mesh.get(id)?.autoPhase?.steps;
        const out = new Set();
        if (Array.isArray(steps)) for (const s of steps) for (const k of Object.keys(s || {})) out.add(k);
        _phaseParams = { id, ids: [...out] };
      }
      return _phaseParams.ids;
    },
    /** Scene-change bridge: transition() → {style, ms}; transition('wipe', 1200). */
    transition: (style, ms) => page.setTransition(style, ms),
    /** Quantize scene changes to the Strudel cycle: 'cycle'|'off' (or bool). */
    quantize: (mode) => page.setQuantize(
      mode === undefined ? undefined : (mode === true ? 'cycle' : mode === false ? 'off' : mode)),

    // — top-level effects —
    /** overlay('skeleton') reads; overlay('sparks', false) writes;
     *  overlay('sparks', "<0 1>") returns a lane toggling per event. */
    overlay: (key, on) => {
      // page.setOverlay also repaints the layer's button and persists it,
      // like a click would (raw overlay.setOption left both stale).
      const write = (v) => (page.setOverlay ? page.setOverlay(key, v) : overlay.setOption(key, v));
      if (on === undefined) return overlay.getOption(key);
      if (isPattern(on)) return knobLane(on, (v) => write(patBool(v)));
      write(!!on);
      return overlay.getOption(key);
    },
    sparkStyle: gs(() => overlay.getSparkStyle(), (s) => overlay.setSparkStyle(s)),
    /** glitch() → all modes; glitch('mosh') reads; glitch('mosh','flip') writes. */
    glitch: (name, mode) => {
      if (name === undefined) return page.getGlitchModes();
      if (mode !== undefined) page.setGlitchMode(name, mode);
      return page.getGlitchModes()[name];
    },
    mosh:   gsConfig(() => overlay.getMoshConfig(),   (c) => overlay.setMoshConfig(c)),
    edge:   gsConfig(() => overlay.getEdgeConfig(),   (c) => overlay.setEdgeConfig(c)),
    /** ascii() reads; ascii({color, vivid, cell}) patches. color: 'mono' |
     *  'color' (each character in its pixels' colour) | 'theme' (theme hue
     *  arc by brightness). On/off is glitch('ascii', mode). */
    ascii:  gsConfig(() => overlay.getAsciiConfig(),  (c) => page.patchAsciiConfig?.(c)),
    /** crawler() reads the spider layer's tunables; crawler({follow, size, …}) patches
     *  them. On/off is overlay('crawler', on) like the other layers. */
    crawler: gsConfig(() => overlay.getCrawlerConfig(), (c) => overlay.setCrawlerConfig(c)),
    stitch: gsConfig(() => overlay.getStitchConfig(), (c) => overlay.setStitchConfig(c)),
    voxel:  gsConfig(() => overlay.getVoxelConfig(),  (c) => overlay.setVoxelConfig(c)),
    logo:       gsBool(() => logoMark.isEnabled(), (on) => page.setLogoOn(on)),
    logoConfig: gsConfig(() => logoMark.getConfig(), (c) => logoMark.setConfig(c)),

    // — set-level fades (the slow open / close of a set) —
    /** Fade the whole instrument: every audio bus ramps natively in its own
     *  context AND the stage fades to black (mirrored into recordings).
     *  fadeOut(20) → 20 s to silence + black; fadeIn(20) back to full.
     *  opts {audio:false} / {visuals:false} fade only one side. Mixer levels
     *  are untouched (the fade multiplies them) and nothing persists — a
     *  reload always comes back at full level. */
    fadeOut: (seconds, opts) => safe(() => fader.fadeOut(seconds, opts)),
    fadeIn:  (seconds, opts) => safe(() => fader.fadeIn(seconds, opts)),
    /** fade(level, seconds) — fade to any level 0..1 (e.g. duck to 0.3). */
    fade:    (level, seconds, opts) => safe(() => fader.fade(level, seconds, opts)),
    /** Current audio-fade level 0..1 (1 = full; interpolates mid-fade). */
    fadeLevel: () => safe(() => fader.level(), 1),
    /** Instantly restore full level + clear the scrim — undo any fade
     *  (alias for fade(1, 0); the engines clamp the ramp to ~40 ms so
     *  it's click-free). */
    unfade:  () => safe(() => fader.fade(1, 0)),

    // — stage state —
    blackout:   gsBool(() => core.isRenderSuspended(), (on) => page.setBlackout(on)),
    zen:        gsBool(() => core.isZen(),    (on) => page.setZen(on)),
    /** Training mode: UI actions echo their qualia.* call in a console strip
     *  at the bottom of the stage (click a line to copy). Persisted. */
    echo:       gsBool(() => !!echoCtl?.isEnabled(), (on) => echoCtl?.setEnabled(on)),
    /** Tether echo: commands from the tether phone remote print on stage as
     *  "tether transmission" lines + their qualia.* code. Persisted. */
    tetherEcho: gsBool(() => !!echoCtl?.isTetherEnabled?.(), (on) => echoCtl?.setTetherEnabled?.(on)),
    /** Keep tether transmissions on screen through zen mode. Persisted. */
    tetherEchoZen: gsBool(() => !!echoCtl?.isTetherZen?.(), (on) => echoCtl?.setTetherZen?.(on)),
    /** Seconds before each tether transmission fades out (0 = never). Persisted. */
    tetherEchoFade: gs(() => echoCtl?.getTetherFade?.() ?? 0, (sec) => echoCtl?.setTetherFade?.(sec)),
    pause:      gsBool(() => core.isPaused(), (on) => page.setPaused(on)),
    fullscreen: gsBool(
      () => !!(document.fullscreenElement || document.webkitFullscreenElement),
      (on) => page.setFullscreen(on)),

    // — theming —
    themes: () => THEMES.map(t => t.id),
    theme:  gs(() => getTheme(), (id) => setTheme(id)),
    cycleTheme: (dir = 1) => cycleTheme(dir),

    // — modulation channels / field reads (for conditionals in patterns) —
    /** All valid modulator source ids (audio.* / pose.* / crowd.* / time.*). */
    CHANNELS: CHANNEL_IDS,
    channels: () => ({ ...core.getChannels() }),
    channel:  (id) => core.getChannels()[id],
    bands: () => ({ ...core.field.audio.bands }),
    crowd: () => ({ ...core.field.crowd }),

    // — qualem snapshots (whole-scene save/recall) —
    qualem: {
      /** Capture the current scene into the saved list. Returns {id, name}. */
      save: (name) => safe(() => {
        const q = page.captureQualem(name ? { name: String(name) } : {});
        const entry = qualemStore.addToList(q, q.name);
        page.refreshQualemList();
        return { id: entry.id, name: entry.name };
      }),
      /** Recall a saved qualem by id or name (case-insensitive). Async. */
      recall: async (ref) => {
        const list = qualemStore.loadList();
        const lower = String(ref ?? '').toLowerCase();
        const entry = qualemStore.getById(ref)
          || list.find(x => x.name.toLowerCase() === lower);
        if (!entry) { qwarn(`[qualia] no qualem "${ref}"`); return null; }
        await page.applyQualem(entry);
        return { id: entry.id, name: entry.name };
      },
      list: () => qualemStore.loadList().map(q =>
        ({ id: q.id, name: q.name, quale: q.activeFxId, updatedAt: q.updatedAt })),
    },

    // — camera (walk + physical) —
    cam: {
      /** Camera-walk (compositor pan/zoom/rotate drift) on/off. */
      walk:       gsBool(() => camWalk.isEnabled(), (on) => page.setCamWalkOn(on)),
      /** Walk feel: {drift,zoom,rotate,punch,minGapS,maxGapS,hydra,pose,post}. */
      walkConfig: gsConfig(() => camWalk.getConfig(), (c) => camWalk.setConfig(c)),
      /** Webcam feed into pose/quales: source('camera'|'off'). */
      source: gs(() => page.getPoseSource(), (v) => page.setPoseSource(v)),
      rotate: gs(() => getRotation(), (deg) => page.setCamRotation ? page.setCamRotation(+deg) : setRotation(deg)),
      mirror: gsBool(() => getMirror(), (on) => page.setCamMirror ? page.setCamMirror(on) : setMirror(on)),
      /** Flip between user/environment cameras (phones). Async. */
      flip: () => safe(() => pose.flipFacing()),
      /** Video inputs: [{index, id, label, active}]. Async (enumerateDevices). */
      list: () => safe(() => page.listCams()),
      /** device() → {id, label} of the open camera (null when off).
       *  device(ref) switches camera — ref is an index into list() (wraps,
       *  negatives count from the end), a deviceId, or a label (exact, then
       *  case-insensitive substring: device('logitech')). Opens the camera if
       *  it's off. Async: resolves to {index, id, label}. A pattern gives a
       *  lane — device("<0 1>/8") — but every switch reopens the track. */
      device: (ref) => {
        if (ref === undefined) return page.getActiveCam();
        if (isPattern(ref)) return knobLane(ref, (v) => { page.selectCam(v).catch(() => {}); });
        return safe(() => page.selectCam(ref));
      },
      /** Cycle to the next / previous video input (wraps). Async. */
      next: () => safe(() => page.stepCam(1)),
      prev: () => safe(() => page.stepCam(-1)),
      /** Preview size: 'small' | 'large' | 'full' | 'under' | 'hidden'.
       *  'under' = full size but UNDER the quale (the quale screen-blends over
       *  the camera). 'hidden' only hides the preview — the camera keeps
       *  running for pose + quales. */
      size: gs(() => page.getCamSize(), (v) => page.setCamSize(v)),
      /** Camera opacity in size 'under', 0.1..1 (default 1). */
      underOpacity: gs(() => page.getCamUnderOpacity(), (v) => page.setCamUnderOpacity(+v)),
      /** Preview on/off without touching the camera: show(false) hides it
       *  (pose keeps tracking), show(true) restores the last visible size. */
      show: gsBool(() => page.getCamSize() !== 'hidden', (on) => page.setCamShown(on)),
      /** Split screen (live camera beside the visualizer):
       *  'off' | 'right' | 'left' | 'below' | 'above'. */
      split: gs(() => page.getCamSplit(), (v) => page.setCamSplit(v)),
      /** Dual camera (duo sets): two cameras in one frame, pose on each.
       *  dual(true) opens a 2nd camera (laptop/desktop with two webcams —
       *  most phones can't run two lenses at once). Async on set. */
      dual: gsBool(() => page.getCamDual(), (on) => { safe(() => page.setCamDual(on)); }),
      /** Dual layout: 'side' | 'stack' | 'pip' | 'blend'. */
      dualLayout: gs(() => page.getCamDualLayout(), (v) => page.setCamDualLayout(v)),
      /** PiP inset corner as seen on screen: 'br' | 'bl' | 'tr' | 'tl'. */
      dualPip: gs(() => page.getCamDualState().pipCorner, (v) => page.setCamDualPip(v)),
      /** Rotate one camera inside its panel: dualRotate(2, 90). dualRotate(n) reads. */
      dualRotate: (cam, deg) => {
        const st = page.getCamDualState();
        if (deg === undefined) return +cam === 2 ? st.rot2 : st.rot1;
        return page.setCamDualRotate(cam, deg);
      },
      /** Swap which camera is the main / first panel: dualSwap(true). */
      dualSwap: gsBool(() => page.getCamDualState().swap, (on) => page.setCamDualSwap(on)),
      /** Pose tracking on camera 2 (pose.b.*): dualPose(false) frees its CPU. */
      dualPose: gsBool(() => page.getCamDualState().pose2, (on) => page.setCamDualPose(on)),
      /** Side / stacked seam — camera 1's share of the frame, 0.2–0.8
       *  (0.5 = halves): dualSplit(0.35). Patternable. */
      dualSplit: gs(() => page.getCamDualState().split, (v) => page.setCamDualSplit(+v)),
      /** PiP inset size as a share of the frame's width, 0.15–0.6. Patternable. */
      dualPipSize: gs(() => page.getCamDualState().pipSize, (v) => page.setCamDualPipSize(+v)),
      /** Blend layout — how camera 2 is laid over camera 1: 'screen' |
       *  'lighten' | 'add' | 'difference' | 'multiply' | 'overlay' | 'mix'
       *  (crossfade). dualBlend('add'), dualBlend({ mode: 'mix', mix: 0.5 }),
       *  dualBlend() → { mode, mix }. A pattern of mode names is a lane. */
      dualBlend: (v) => {
        if (isPattern(v)) return knobLane(v, (m) => page.setCamDualBlendMode(String(m)));
        if (typeof v === 'string') page.setCamDualBlendMode(v);
        else if (v && typeof v === 'object') {
          if (v.mode !== undefined) page.setCamDualBlendMode(String(v.mode));
          if (v.mix !== undefined) page.setCamDualBlendMix(+v.mix);
        }
        const st = page.getCamDualState();
        return { mode: st.blendMode, mix: st.blendMix };
      },
      /** Blend strength of the top camera, 0–1. Patternable. */
      dualMix: gs(() => page.getCamDualState().blendMix, (v) => page.setCamDualBlendMix(+v)),
      /** Frame one camera inside its panel (skeletons follow):
       *    dualFrame(2, { x: 0.4, zoom: 1.5 })  merge — x / y in [-1, 1] slide
       *      the picture right / down by a share of what is cropped off,
       *      zoom 1–4 (blend: from 0.5);
       *    dualFrame(2, 'x', 0.4)               one value — or a pattern, as a lane;
       *    dualFrame(2, null)                   re-centre;
       *    dualFrame(2)                         read { x, y, zoom }. */
      dualFrame: (cam, a, b) => {
        if (typeof a === 'string' && b !== undefined) {
          if (!['x', 'y', 'zoom'].includes(a)) return page.getCamDualFrame(cam);
          if (isPattern(b)) return knobLane(b, (v) => page.setCamDualFrame(cam, { [a]: +v }));
          return page.setCamDualFrame(cam, { [a]: +b });
        }
        if (a === null || a === false || (a && typeof a === 'object' && !isPattern(a))) return page.setCamDualFrame(cam, a);
        return page.getCamDualFrame(cam);
      },
      /** Hardware camera zoom where supported; zoom() reads caps' value. */
      zoom: (v) => {
        if (isPattern(v)) return knobLane(v, (x) => pose.setZoom(+x));
        if (v !== undefined) safe(() => pose.setZoom(+v));
        return pose.getZoomCaps()?.value ?? null;
      },
      /** Hardware capabilities of the active camera track (exposureMode,
       *  exposureCompensation, exposureTime, iso, brightness, contrast,
       *  colorTemperature, torch) — null when no camera is open or the
       *  track reports none (e.g. iOS Safari). */
      caps: () => pose.getCamCaps(),
      /** Apply hardware controls by capability name — the dark-stage lever:
       *  qualia.cam.adjust({ exposureCompensation: 2 }). Persisted (except
       *  torch) and re-applied on the next camera open. Resolves to caps. */
      adjust: (patch) => safe(() => page.applyCamAdjust?.(patch)),
      /** Reset the light pipeline: low-light boost off, hardware overrides
       *  cleared, exposure back to continuous, torch off; under-opacity 100%.
       *  Zoom / facing / rotation / size / lens gap / dual layout are untouched. */
      reset: () => safe(() => page.resetCamDefaults?.()),
    },

    // — pose pipeline —
    pose: {
      smoothing:  gs(() => pose.getSmoothing(),  (v) => page.setPoseSmoothing(+v)),
      poses:      gs(() => pose.getNumPoses(),   (n) => page.setNumPoses(n | 0)),
      thresholds: gsConfig(() => pose.getThresholds(), (t) => page.setPoseThresholds(t)),
      linger:     gs(() => pose.getLingerMs(),   (ms) => page.setPoseLinger(+ms)),
      /** Skeleton size about the screen centre — 1 = raw landmarks. */
      scale:      gs(() => pose.getScale(),      (v) => page.setPoseScale(+v)),
      /** Skeleton position shift (after scale), as a fraction of the screen:
       *  offsetX >0 = right, offsetY >0 = up. 0 = centred; clamped ±1. */
      offsetX:    gs(() => pose.getOffsetX(),    (v) => page.setPoseOffset?.('x', +v)),
      offsetY:    gs(() => pose.getOffsetY(),    (v) => page.setPoseOffset?.('y', +v)),
      fps:        gs(() => pose.getDetectFps(),  (v) => page.setPoseFps(+v)),
      /** Landmarker model: 'lite' (fast) | 'full' (low-light robust) |
       *  'heavy' (accurate, slow). Rebuilds the landmarker on change. */
      model:      gs(() => pose.getModelQuality(), (q) => page.setPoseModel?.(q)),
      /** Software boost for the frames the DETECTOR sees (preview stays
       *  raw): {amount 0..1, auto}. lowLight({auto:true}) meters the room
       *  and tone-maps (white balance + levels + shadow lift). */
      lowLight:   gsConfig(() => pose.getLowLight(), (c) => page.setLowLight?.(c)),
      /** Gain the low-light boost is applying right now (1 = passthrough). */
      lowLightGain: () => pose.getLowLightGain(),
      lowLightRoom: () => pose.getLowLightRoom?.() ?? null,
      /** True while pose is in its rescue search: nobody believable was found,
       *  so the detector gets a strong shadow lift and re-detects every frame. */
      rescuing:   () => !!pose.isRescuing?.(),
      /** Detector-only centre-crop zoom for a far stage, 1..3 (1 = off).
       *  The preview stays wide; landmarks map back to the full frame. */
      detectZoom: gs(() => pose.getDetectZoom(), (v) => page.setDetectZoom?.(+v)),
      /** Dark stage — one switch: full model, longer linger, heavier
       *  smoothing, slower detect rate, auto low-light boost. Off restores previous values. */
      darkStage:  gsBool(() => !!page.getDarkStage?.(), (on) => page.setDarkStage?.(on)),
      /** Number of people currently tracked. */
      people: () => core.field.pose.people.length,
      /** Per-person tracking confidence (mean landmark visibility, 0..1). */
      confidence: () => core.field.pose.people.map(p => p.confidence),
      /** Reset every pose setting to its default — smoothing, rate,
       *  thresholds, linger, scale, shift, detect zoom, horns sliders and
       *  needs-body, model (lite), dark stage + night boost off, 3 poses. */
      reset: () => safe(() => page.resetPoseDefaults?.()),
    },

    // — metal horns 🤘 (hand-gesture detection + reaction) —
    horns: {
      /** Detection on/off. While on, the pose worker also runs MediaPipe
       *  hand tracking (camera must be on); a held 🤘 flashes the void*
       *  logo + nightcall eyes, one-shots the configured sound, and fires
       *  a `qualia:horns` window event. */
      enabled: gsBool(() => page.getHornsOn?.(), (on) => page.setHornsOn?.(on)),
      /** Reaction config: {sound, logoMs, eyesMs}. `sound` names any
       *  registered Strudel sound ('' = silent; default 'voidstar' — a
       *  bundled shabda render, registered at Strudel boot); `logoMs` /
       *  `eyesMs` are the void* logo and nightcall red-eyes flash lengths
       *  (0 = skip that flash). Trigger gates (also on the pose card):
       *  `sensitivity` 0 strict … 1 loose (default 0.5), `holdMs` hold
       *  before firing (default 500), `needsBody` only fire while pose
       *  tracks a person (default true). Detection sleeps while paused.
       *  horns.config() reads; ({...}) merges. */
      config: gsConfig(() => page.getHornsConfig?.() || {}, (c) => page.patchHornsConfig?.(c)),
      /** Times the horns fired this session. */
      count: () => page.getHornsCount?.() ?? 0,
      /** Inside a held horns gesture right now? (for pattern conditionals) */
      active: () => !!page.isHornsActive?.(),
      /** Trigger the reaction manually — soundcheck the flash/sample
       *  without throwing horns (or bind it to a pad key). */
      fire: () => { safe(() => page.fireHorns?.()); },
    },

    // — hat tracking (hat.js / hat-runtime.js) —
    hat: {
      /** Tracking on/off (the picked colour is kept). */
      enabled: gsBool(() => !!page.getHatConfig?.()?.on, (on) => page.patchHatConfig?.({ on })),
      /** Set the hat's colour from the live picture at (x, y), raw camera
       *  frame coords 0..1 — the pose card's pick button does this from a tap.
       *  Turns tracking on. */
      pick: (x, y) => !!safe(() => page.pickHat?.(x, y), false),
      /** {on, tol 0..1, tip bool, tipAction 'none'|'next'|'prev', glow bool,
       *  color {cr, cg, lum}} — config() reads; ({...}) merges. */
      config: gsConfig(() => page.getHatConfig?.() || {}, (c) => page.patchHatConfig?.(c)),
      /** Live hat: {seen, x, y, size, angle, major, minor, tipAt, tips} or null. */
      state: () => safe(() => page.getHatState?.(), null),
      /** Tips of the hat this session. */
      tips: () => page.getHatTips?.() ?? 0,
      /** Fire a tip of the hat by hand (soundcheck the flash / action). */
      tip: () => { safe(() => page.fireHatTip?.()); },
    },

    // — audience entanglement (null-safe before boot / with no room open) —
    entangle: {
      open:   () => safe(() => page.getEntangle()?.open()),
      close:  () => safe(() => page.getEntangle()?.close()),
      isOpen: () => !!safe(() => page.getEntangle()?.isOpen(), false),
      /** mode('vote') reads; mode('phase', true) writes. Modes: pose/param/vote/phase/skeleton. */
      mode: (m, on) => safe(() => {
        const e = page.getEntangle();
        if (!e) return null;
        if (on !== undefined) e.setMode(m, !!on);
        return e.getModes()[m];
      }),
      autoVote: (on) => safe(() => {
        const e = page.getEntangle();
        if (!e) return null;
        if (on !== undefined) e.setAutoVote(!!on);
        return e.getAutoVote();
      }),
      /** whitelist() lists crowd-drivable param ids; whitelist(id) toggles one. */
      whitelist: (id) => safe(() => {
        const e = page.getEntangle();
        if (!e) return [];
        if (id !== undefined) e.toggleWhitelist(id);
        return e.getWhitelist();
      }, []),
      peers: () => safe(() => page.getEntangle()?.peerCount() ?? 0, 0),
      room:  () => safe(() => page.getEntangle()?.getRoomId() ?? null),
    },

    // — audio analysis engine —
    audio: {
      /** Reactivity source mode: 'off'|'mic'|'mix'|'all'. Async on set. */
      mode: (m) => {
        if (m !== undefined) safe(() => page.setAudioMode(m));
        return page.getAudioMode();
      },
      /** Band/beat tunables {gain, ema, thresh, cooldown}. */
      tunables: gsConfig(() => audio.getTunables(), (t) => page.setAudioTunables(t)),
      /** preset() lists names; preset('metal') applies a pipeline tuning. */
      preset: (name) => {
        if (name === undefined) return [...AUDIO_PRESET_NAMES];
        return page.applyAudioPreset(name) ? name : null;
      },
      /** Hard-kick gates — what fires blip/flip glitches and the cam walk's
       *  re-aim: {floor, ratio, dominance, cooldown(ms)}. kick() reads;
       *  kick({ratio: .8, cooldown: 4000}) merges; kick('default') resets.
       *  Lower ratio = more kicks count; cooldown = min ms between fires. */
      kick: (c) => {
        if (c === 'default' || (c && typeof c === 'object')) page.patchHardKickConfig?.(c);
        return { ...(page.getHardKickConfig?.() || {}) };
      },
      /** Hard kicks so far: {count, agoMs} — agoMs since the last one (null = none yet). */
      kicks:    () => page.getHardKicks?.() ?? { count: 0, agoMs: null },
      levels:   () => ({ ...audio.getLevels() }),
      clipping: () => audio.isClipping(),
    },

    // — strudel transport / mix (the panel's own knobs, from code) —
    strudel: {
      play:    () => strudel.play(),
      stop:    () => strudel.stop(),
      playing: () => strudel.isPlaying(),
      cps:     gs(() => strudel.getStrudelCps(), (v) => strudel.setCps(+v)),
      volume:  gs(() => strudel.getVolume(), (v) => strudel.setVolume(+v)),
      mute:    gsBool(() => strudel.isMuted(), (on) => strudel.setMuted(on)),
      limiter: gsBool(() => strudel.getLimiter(), (on) => strudel.setLimiter(on)),
    },

    // — sequencer —
    seq: {
      play:    () => sequencer.play(),
      stop:    () => sequencer.stop(),
      playing: () => sequencer.isPlaying(),
      cps:     gs(() => sequencer.getCps(), (v) => sequencer.setCps(+v)),
      volume:  gs(() => sequencer.getVolume(), (v) => sequencer.setVolume(+v)),
      mute:    gsBool(() => sequencer.isMuted(), (on) => sequencer.setMuted(on)),
      kit:     gs(() => sequencer.getKitId(),    (id) => sequencer.setKit(id)),
      genre:   gs(() => sequencer.getGenreId(),  (id) => sequencer.setGenre(id)),
      source:  gs(() => sequencer.getSourceId(), (id) => sequencer.setSource(id)),
      random:  () => safe(() => sequencer.patterns.random()),
      /** Current pattern model (read-only snapshot use — don't mutate live). */
      pattern: () => safe(() => sequencer.patterns.getCurrent()),
      /** Wipe every hit (one undoable edit — same path as the tether pad). */
      clear:   () => !!safe(() => sequencer.clearPattern(), false),
      /** Undo / redo over tap-writes + clears (tether's ↶/↷ pads). */
      undo:    () => !!safe(() => sequencer.tapUndo(), false),
      redo:    () => !!safe(() => sequencer.tapRedo(), false),
    },

    // — looper + rig —
    looper: {
      play:    () => safe(() => looper.play()),
      stop:    () => safe(() => looper.stop()),
      playing: () => !!safe(() => looper.isPlaying(), false),
      /** record() toggles via the same button path as the pad (keeps grid/sync). */
      record: (on) => {
        const rec = !!safe(() => looper.isRecording(), false);
        if (on === undefined || !!on !== rec) {
          document.getElementById('btn-looper-record')?.click();
        }
        return !!safe(() => looper.isRecording(), false);
      },
      recording: () => !!safe(() => looper.isRecording(), false),
      /** Retroactive grab — same as the rig's "grab" pad key. */
      grab:         () => document.getElementById('btn-looper-retro')?.click(),
      freeze:       () => safe(() => looper.toggleFreeze()),
      freezePop:    () => safe(() => looper.freezePop()),
      freezeRegrab: () => safe(() => looper.freezeRegrab()),
      freezeClear:  () => safe(() => looper.freezeClear()),
      frozen:       () => !!safe(() => looper.isFrozen(), false),
      rigLevel: gs(() => looper.getRig().level, (v) => looper.setRigLevel(+v)),
      rigMute:  gsBool(() => looper.getRig().muted, (on) => looper.setRigMuted(on)),
      // — named code tracks: the imperative side of the Strudel track() function —
      /** Every track with a take or a name: [{index, name, cycles, playing, muted, …}]. */
      tracks: () => safe(() => looper.code.list(), []),
      /** Capture a fixed-length take right now (count-in → `cycles` → loop),
       *  outside the declarative track() flow: capture('a', 4, {snap, lead}).
       *  Always records, replacing an existing take of that name. */
      capture: (name, cycles, o) => !!safe(() => _looperBindings?.capture(name, cycles, o), false),
      /** Name a track (by panel row number, or its current name) so code can
       *  reach it: name(2, 'riff') → tape('riff'), s("loop_riff"), track('riff').
       *  name(2, null) removes the name. */
      name: (ref, name) => !!safe(() => _looperBindings?.name(ref, name), false),
      /** Delete a track by name (or panel row number) — take and all. */
      clear: (ref) => !!safe(() => looper.code.clear(ref), false),
      /** Delete every named track the current code no longer declares (the
       *  takes you recorded, didn't like, and removed the line for). → names. */
      prune: () => safe(() => _looperBindings?.prune(), []) || [],
    },
    rig: {
      /** Signal transport (same idiom as vox.start/stop): play opens the input
       *  capture and sends the live signal to the mix; stop silences it and
       *  releases the input device — signal only. The rig header's ■ is
       *  stopAll: signal + loops + freeze stack, everything the rig sounds. */
      play:    () => safe(() => looper.playSignal()),
      stop:    () => safe(() => looper.stopSignal()),
      stopAll: () => safe(() => looper.stopRig()),
      playing: () => !!safe(() => looper.isSignalOn(), false),
      /** Auto-start the signal when an evaluate calls track(), tape(),
       *  ._rigscope() or rigscope() and it's stopped (default true). Only ever
       *  starts it; autoplay(false) leaves the transport to you. */
      autoplay: gsBool(() => _autoSignalPref, (on) => {
        _autoSignalPref = !!on;
        _looperBindings?.setAutoSignal?.(_autoSignalPref);
      }),
      /** Toggle a pedalboard stage: earth/metal/comp/spring/delay/reverb/eq/geq/peq/
       *  cab/amp/hpf, or a noise gate — gate (strip-wide), earthGate/metalGate
       *  (per-pedal; each only runs while its drive is engaged). `boost` is the
       *  solo switch (output lift + delay nudge); boostMid/boostBloom/boostEp/
       *  boostSat are the four boost pedals, each independent of solo. `octave` is the polyphonic
       *  octave pedal (params direct/sub1/sub2/up/range/tone, 0–1). */
      toggle: (stage) => safe(() => looper.toggleStripStage(stage)),
      /** Read or set a stage's on/off: stage('delay') → bool; stage('delay',
       *  true) engages it (idempotent, unlike toggle — what the tether echo
       *  prints, so a pasted line always lands in the state it shows). */
      stage: (name, on) => safe(() => {
        if (on !== undefined && !!on !== !!looper.isStripStageOn(name)) looper.toggleStripStage(name);
        return !!looper.isStripStageOn(name);
      }, false),
      /** Set one stage param, e.g. param('delay','mix',0.4). */
      param:  (stage, name, v) => safe(() => looper.setStripParam(stage, name, +v)),
      /** Tone presets — the amp+eq+cab trio saved in the rig's tone zone.
       *  tone('name') applies one; saveTone() snapshots the current trio;
       *  tones() lists names. */
      tone:     (name) => !!safe(() => looper.applyTone(name), false),
      saveTone: (name) => safe(() => looper.saveTone(name), ''),
      tones:    () => safe(() => looper.listTones(), []),
    },

    // — vox (vocoder / harmonizer) —
    vox: {
      start:  () => safe(() => vocoder.start()),
      stop:   () => safe(() => vocoder.stop()),
      active: () => !!safe(() => vocoder.isActive(), false),
      mute:   gsBool(() => vocoder.isMuted(), (on) => vocoder.setMuted(on)),
      output: gs(() => vocoder.getOutput(), (v) => vocoder.setOutput(+v)),
      config: gsConfig(() => vocoder.getConfig(), (c) => vocoder.setConfig(c)),
      harmony: gsBool(() => harmonizer.isEnabled(), (on) => harmonizer.setEnabled(on)),
    },

    // — modem simulator (dial-up tone generator) —
    // A performance sound-generator: dial tone, DTMF, the 2100 Hz answer tone,
    // the V.8 handshake warble, V.34 line-probe chord, and the V.32 (9600 bps)
    // data carrier — plus honest 300-baud FSK that transmits real bytes as
    // audible bleeps you could decode. All one-shots, fired at eval time
    // (drive them rhythmically with qcall or the `modem()` lane). Null-safe
    // before the modem's private context has spun up.
    modem: {
      /** Emit what an AT command would sound like on the line: `ATDT<digits>`
       *  → dial tone then DTMF; any other command → a short FSK "typing" chirp. */
      command: (str) => safe(() => modem?.command(str)),
      /** Transmit `str` as sound. mode 'fsk' (default, HONEST — the bleeps are
       *  the bytes) or 'carrier' (aesthetic V.32 hiss). Also {baud, channel,
       *  pan}. */
      data: (str, o) => safe(() => modem?.data(str, o || {})),
      /** The full cinematic handshake into the carrier. Options: {number,
       *  farEnd, probe, busy, rings, dwell}. */
      connect: (o) => safe(() => modem?.connect(o || {})),
      /** Drop the carrier back to dial tone. */
      hangup: () => safe(() => modem?.hangup()),
      /** Play the modem as an instrument: a Hz number, a [chord], a DTMF
       *  digit/'#', 'mark'/'space' (V.21 FSK), or 'answer' (2100 Hz). */
      whistle: (spec, durSec) => safe(() => modem?.whistle(spec, durSec)),
      /** Raw tone primitive — one Hz or an array (a chord), for durSec. */
      tone: (freqs, durSec, o) => safe(() => modem?.tone(freqs, durSec, o || {})),
      /** DTMF-dial a digit string (',' = Hayes pause). */
      dtmf: (digits) => safe(() => modem?.dtmf(digits)),
      /** Current line state: 'idle'|'dialing'|'handshake'|'connected'. */
      state: () => safe(() => modem?.state(), 'idle'),
      /** Silence everything immediately. */
      stop: () => safe(() => modem?.stop()),
    },

    // — audio-file player —
    // Play an existing track (mp3/wav/m4a/ogg/flac) through the qualia signal:
    // it drives the visual reactivity, monitors to the speakers, and lands in
    // the recordable mix (present in the 'mix'/'all' audio modes). The UI file
    // picker loads local files; from code, load() also takes a URL (must be
    // CORS-reachable). Play your rig over the top in 'all' mode.
    player: {
      /** Load a track. `input` is a URL string, a File/Blob, or an ArrayBuffer.
       *  Returns a Promise<boolean>. Replaces (and stops) any current track. */
      load: (input, name) => Promise.resolve(safe(() => filePlayer?.load(input, name), false)),
      /** Start / restart playback from the current position. */
      play: () => safe(() => filePlayer?.play()),
      /** Pause, banking the position for the next play(). */
      pause: () => safe(() => filePlayer?.pause()),
      /** Toggle play/pause. */
      toggle: () => safe(() => filePlayer?.toggle()),
      /** Stop and rewind to the start (drops out of the mix). */
      stop: () => safe(() => filePlayer?.stop()),
      /** Seek to `sec` seconds. */
      seek: (sec) => safe(() => filePlayer?.seek(sec)),
      /** Loop the track — get()/set(bool). */
      loop: gsBool(() => filePlayer?.getLoop() ?? false, (on) => filePlayer?.setLoop(on)),
      /** Playback level into speakers + recording (0..~1.5) — get()/set(v). */
      level: gs(() => filePlayer?.getLevel() ?? 1, (v) => filePlayer?.setLevel(+v)),
      /** Current head position, seconds. */
      position: () => safe(() => filePlayer?.getPosition(), 0),
      /** Track length, seconds. */
      duration: () => safe(() => filePlayer?.getDuration(), 0),
      /** True while the track is playing. */
      playing: () => !!safe(() => filePlayer?.isPlaying(), false),
      /** Practice: playback speed 0.25..1.5 (1 = normal) — get()/set(v). */
      speed: gs(() => filePlayer?.getRate() ?? 1, (v) => filePlayer?.setRate(+v)),
      /** Practice: hold the pitch when slowed (time-stretch) — get()/set(bool). */
      pitchLock: gsBool(() => filePlayer?.getPitchLock() ?? true, (on) => filePlayer?.setPitchLock(on)),
      /** Practice: transpose in semitones (−12..12) — get()/set(n). */
      transpose: gs(() => filePlayer?.getTranspose() ?? 0, (v) => filePlayer?.setTranspose(+v)),
      /** Practice: loop region. region() → {start, end} | null; region(a, b)
       *  sets it (seconds; null leaves that side open); region(null) clears. */
      region: (...args) => safe(() => {
        if (!args.length) return filePlayer?.getRegion() ?? null;
        if (args[0] === null && args.length === 1) { filePlayer?.clearRegion(); return null; }
        filePlayer?.setRegion(args[0], args[1]);
        return filePlayer?.getRegion() ?? null;
      }, null),
      /** Practice: speed trainer — trainer() → cfg; trainer({on, step, every, target}). */
      trainer: (cfg) => safe(() => {
        if (cfg && typeof cfg === 'object') filePlayer?.setTrainer(cfg);
        return filePlayer?.getTrainer() ?? null;
      }, null),
      /** Full snapshot: {ready, playing, loop, level, name, duration, position,
       *  rate, pitchLock, transpose, region, marks, trainer, stretching}. */
      state: () => safe(() => filePlayer?.getState(), null),
    },

    // — perf levers (grouped; the flat legacy names stay too) —
    perf: {
      fps:         gs(() => core.getMaxFps(), (v) => core.setMaxFps(v)),
      dpr:         gs(() => core.getDprCap(), (v) => core.setDprCap(+v)),
      reactFps:    gs(() => core.getReactFps(), (v) => core.setReactFps(v)),
      reactSmooth: gs(() => core.getReactSmoothing(), (v) => core.setReactSmoothing(+v)),
    },

    /** Searchable console help for this API (same data as the funcs tab). */
    help: (query) => {
      const hits = groupByCategory(filterFunctions(query, QUALIA_FUNCTIONS)).flatMap(([, fs]) => fs);
      let cat = null;
      for (const f of hits) {
        if (f.category !== cat) { cat = f.category; console.log(`\n— ${cat} —`); }
        console.log(`${f.name}${f.signature ? '  ' + f.signature : ''}\n    ${f.doc}`);
        if (f.example) console.log(f.example.replace(/^/gm, '      '));
      }
      if (!hits.length) console.log(`[qualia] no help entries match "${query}"`);
      return `${hits.length} entries`;
    },
  };

  // — live-coding mode (code-mode.js) —
  // Every control goes through the public api, so code mode switches things
  // exactly the way typing the echoed line would.
  const CODE_OVERLAYS = ['skeleton', 'sparks', 'aura', 'hands', 'nightcall', 'ripples', 'crawler'];
  const codeMode = createCodeMode({
    controls: [
      { key: 'autoCycle', label: 'auto-cycle', off: 0,
        get: () => page.getCyclePeriod(), set: (v) => api.autoCycle(v),
        expr: (v) => `qualia.autoCycle(${v})` },
      { key: 'autoPhase', label: 'auto-phase', off: 0,
        get: () => page.getPhasePeriod(), set: (v) => api.autoPhase(v),
        expr: (v) => `qualia.autoPhase(${v})` },
      ...Object.keys(page.getGlitchModes()).map((name) => ({
        key: `glitch.${name}`, label: name, off: 'off',
        get: () => page.getGlitchModes()[name], set: (v) => api.glitch(name, v),
        expr: (v) => `qualia.glitch('${name}', '${v}')`,
      })),
      ...CODE_OVERLAYS.map((key) => ({
        key: `overlay.${key}`, label: key, off: false,
        // nightcall: the user's state, not a horns-flash transient.
        get: () => !!(page.getOverlay ? page.getOverlay(key) : overlay.getOption(key)),
        set: (v) => api.overlay(key, v),
        expr: (v) => `qualia.overlay('${key}', ${v})`,
      })),
      { key: 'camWalk', label: 'cam walk', off: false,
        get: () => !!camWalk.isEnabled(), set: (v) => api.cam.walk(v),
        expr: (v) => `qualia.cam.walk(${v})` },
      { key: 'logo', label: 'logo', off: false,
        get: () => !!logoMark.isEnabled(), set: (v) => api.logo(v),
        expr: (v) => `qualia.logo(${v})` },
      { key: 'quale', label: 'quale', off: 'null',
        get: () => core.activeId(), set: (v) => setQuale(v),
        expr: (v) => `qualia.quale('${v}')` },
    ],
    show: (lines) => echoCtl?.burst?.(lines),
    onChange: (on) => page.onCodeMode?.(on),
  });
  /** Live-coding mode: code(true) snapshots the scene and strips it bare
   *  (auto-cycle/phase, posts, layers, cam walk, logo off; null quale);
   *  code(false) restores whatever you didn't change meanwhile. Each change
   *  echoes as its qualia.* call on the stage. code() reads; a pattern
   *  toggles per event. `livecode` is the same function. */
  api.code = gsBool(() => codeMode.isActive(), (on) => codeMode.set(on));
  api.livecode = api.code;
  /** Values code mode saved on entry (null when not in code mode). */
  api.codeSnapshot = () => codeMode.snapshot();

  // Merge into the object strudel-hydra created. Existing keys win — nothing
  // this module defines may break `setParam`/`getField`/`mixer`/the editor
  // knobs that shipped before it existed.
  const g = globalThis;
  const existing = (g.qualia && typeof g.qualia === 'object') ? g.qualia : {};
  for (const [k, v] of Object.entries(api)) {
    if (!(k in existing)) existing[k] = v;
  }
  g.qualia = existing;
  // viz / palette / kit / scales as bare globals too: `._scope(viz())` reads
  // better in a pattern than `._scope(qualia.viz())`. Never clobbers a global
  // someone else owns.
  for (const k of ['viz', 'palette', 'kit', 'scales']) {
    if (g[k] === undefined) g[k] = existing[k];
    else if (g[k] !== existing[k]) console.warn(`[qualia] global "${k}" already defined — use qualia.${k}`);
  }

  // Page-side hooks the bindings need but that don't belong on the public
  // `qualia` object: the topbar pulse when a lane yields, and the arm counter
  // that tells a lane whether its claim has been superseded.
  installStrudelBindings(existing, {
    flashAuto: (kind) => page.flashAuto?.(kind),
    armEpoch:  (kind) => page.autoArmEpoch?.(kind) ?? 0,
    looper,
  });
  return existing;
}

// ── Strudel-side pattern functions ─────────────────────────────────────────
//
// The @strudel/repl bundle exposes its whole eval scope on globalThis
// (register, reify, Pattern, silence, …) once the REPL initialises — the
// same bulk-global path strudel-hydra already relies on for samples()/
// getAudioContext(). We poll for it (cheap property checks) and register
// exactly once; Pattern.prototype persists across editor re-mounts so
// re-registration is never needed.
//
// Timing: onTrigger callbacks fire when the cyclist SCHEDULES a hap —
// `latency` seconds before it sounds. Callbacks receive
// (hap, currentTime, cps, targetTime); we defer the visual apply by
// (targetTime − currentTime) so code-driven changes land on the audible
// beat, not the scheduling edge. Clamped defensively in case a scheduler
// variant reports garbage.
let _strudelBindingsInstalled = false;
let _bindPollT = null;
// Handle from installLooperBindings (track() + the looper widgets), once the
// Strudel globals exist — qualia.looper.capture() goes through its queue.
let _looperBindings = null;
let _autoSignalPref = true;   // qualia.rig.autoplay — survives the bindings installing late

function atAudibleTime(args, fn) {
  const hap = args[0];
  const currentTime = args[1];
  const targetTime  = args[3];
  const delay = (typeof currentTime === 'number' && typeof targetTime === 'number')
    ? Math.max(0, Math.min(2, targetTime - currentTime))
    : 0;
  if (delay > 0.005) setTimeout(() => fn(hap), delay * 1000);
  else fn(hap);
}

// A control chained onto an enclosing stack — stack(...).room(.5) — unions
// every hap value into a control object, tucking a lane's plain value under
// the `value` key ({value: 'chaos', room: .5}). Unwrap it so lanes see what
// the user actually wrote; the raw hap stays available to qcall/qtrig fns.
// Shared by the registered lane functions below and the patterned knobs above.
const laneValue = (hap) => {
  const v = hap?.value;
  return (v && typeof v === 'object' && 'value' in v) ? v.value : v;
};

function tryRegisterStrudelBindings(api, hooks) {
  const g = globalThis;
  if (typeof g.register !== 'function' || typeof g.reify !== 'function') return false;

  // Never clobber a global Strudel (or the user) already owns — if a future
  // bundle ships a `quale`, theirs wins and we just log the conflict.
  const define = (name, fn) => {
    const cur = g[name];
    if (cur !== undefined && !cur?.__qualiaBinding) {
      console.warn(`[qualia] strudel binding "${name}" skipped — global already defined`);
      return;
    }
    const f = g.register(name, fn);
    f.__qualiaBinding = true;
    g[name] = f;
  };

  // A plain global (not a register()ed pattern function — its arguments are
  // names and numbers, not patterns), under the same no-clobber rule.
  const defineFn = (name, fn) => {
    const cur = g[name];
    if (cur !== undefined && !cur?.__qualiaBinding) {
      console.warn(`[qualia] strudel binding "${name}" skipped — global already defined`);
      return;
    }
    fn.__qualiaBinding = true;
    g[name] = fn;
  };
  // An inline editor widget, through the hook Strudel's own _scope/_pianoroll
  // use: registerWidget tells the transpiler to give `.name(…)` calls a slot
  // under their line and installs Pattern.prototype[name] = (id, options) →
  // fn(id, options, pattern); fn hands its element to setWidget(id, el).
  const defineWidget = (name, fn) => {
    const proto = g.Pattern?.prototype;
    if (typeof g.registerWidget !== 'function' || typeof g.setWidget !== 'function' || !proto) {
      console.warn(`[qualia] strudel widget "${name}" skipped — this bundle doesn't expose registerWidget`);
      return;
    }
    if (proto[name] && !proto[name].__qualiaBinding) {
      console.warn(`[qualia] strudel widget "${name}" skipped — Pattern.${name} already defined`);
      return;
    }
    g.registerWidget(name, fn);
    if (proto[name]) proto[name].__qualiaBinding = true;
  };

  // A plain global VALUE (a pattern, not a function), same no-clobber rule.
  const defineValue = (name, value) => {
    if (g[name] !== undefined && g[name] !== value) {
      console.warn(`[qualia] strudel binding "${name}" skipped — global already defined`);
      return;
    }
    g[name] = value;
  };
  // A stage name for Strudel's `silence` — the empty pattern, which is the
  // neutral thing to hang a widget on (`aether._rigscope(viz())`) when it
  // shouldn't sit on a sounding line. `silence._rigscope()` reads, to an
  // audience, like a scope of nothing; this reads like where the signal is
  // coming from.
  if (g.silence) {
    defineValue('aether', g.silence);
  }

  // ── Looper: track() + the ._wave() / ._rigscope() widgets ─────────────────
  // (defineFn('track') / defineWidget('_wave') / defineWidget('_rigscope')
  // live in looper-strudel.js.)
  try {
    _looperBindings = installLooperBindings({ g, looper: hooks.looper, defineFn, defineWidget });
    _looperBindings?.setAutoSignal?.(_autoSignalPref);
  } catch (e) {
    console.warn('[qualia] looper strudel bindings skipped:', e);
  }

  // A silent control lane: fires `apply` per hap at its audible time and
  // produces no sound (dominant onTrigger) — stack it next to audio patterns.
  const lane = (pat, apply) =>
    g.reify(pat).onTrigger((...args) => atAudibleTime(args, apply), true);

  // ── Auto-yield: a lane claims the wheel ───────────────────────────────────
  // A `quale()` lane and auto-cycle drive the same knob; `qphase()`,
  // `qpreset()` and a colliding `qset()` all write the same params auto-phase
  // steps. With both running, one control has two masters: the lane sets a
  // look, the dwell timer moves it seconds later, the lane snaps it back on its
  // next hap — on stage that reads as the visuals stuttering, and it's the one
  // thing a performer can't debug mid-set. The typed pattern is the more
  // specific intent, so a lane CLAIMS the wheel and the matching timer stands
  // down.
  //
  // Last deliberate act wins, and a claim is how a lane takes its turn:
  //
  //   - One claim per lane INSTANCE. A lane object is built fresh by every
  //     editor eval, so re-evaluating the pattern hands the wheel back.
  //   - The claim is spent even when the timer was already off — the lane
  //     asserting itself is the event, not the write. So anything explicit you
  //     do afterwards STICKS instead of being clawed back on the next hap of a
  //     lane that already had its say.
  //   - Deliberately ARMING a timer (topbar toggle, dwell picker, hotkey,
  //     `autoCycle(true)`, a qualem recall) bumps page.autoArmEpoch and voids
  //     any outstanding claim, so an explicit arm outranks even a lane that
  //     hasn't fired yet — recall a scene between a `.slow(32)` lane's haps and
  //     the recall stands. The yield itself only ever writes 0, so it can't
  //     void its own claim.
  //
  // Reversible by design: the yield goes through setCyclePeriod/setPhasePeriod,
  // so the topbar toggle flips with it, the remembered dwell survives, and one
  // click (or `qualia.autoCycle(true)`) puts it back. `qualia.autoYield(false)`
  // opts out entirely for anyone who wants the two layered.
  const knobFor = (kind) => (kind === 'cycle' ? api.autoCycle : api.autoPhase);
  const armEpoch = (kind) => hooks?.armEpoch?.(kind) ?? 0;

  /** A single lane instance's one-shot claim on `kind`'s wheel. */
  const yieldClaim = (kind) => {
    const born = armEpoch(kind);
    let spent = false;
    // Also lets a caller skip work it only needs in order to decide whether to
    // claim — see the `qset` collision scan below.
    const live = () => !spent && _autoYield && armEpoch(kind) === born;
    const claim = () => {
      if (!live()) return;
      spent = true;
      const knob = knobFor(kind);
      if (!(knob().seconds > 0)) return;   // nothing to stand down
      knob(0);
      hooks?.flashAuto?.(kind);
      const restore = kind === 'cycle' ? 'autoCycle' : 'autoPhase';
      console.info(`[qualia] auto-${kind} off — a pattern lane took the wheel (qualia.${restore}(true) to restore, qualia.autoYield(false) to keep both)`);
    };
    claim.live = live;
    return claim;
  };

  // Switch the active quale per event: quale("<chladni fractal>").slow(8)
  // Claims only on a resolved id — a typo'd quale name fizzles with a warning
  // and must not cost the performer their cycle settings.
  define('quale', (pat) => {
    const claim = yieldClaim('cycle');
    return lane(pat, (hap) => { if (api.quale(String(laneValue(hap))) !== null) claim(); });
  });

  // Drive an active-quale param from a pattern: qset("hue", sine.segment(16))
  // (continuous signals need .segment(n) to become discrete events).
  //
  // Claims auto-phase only on a COLLISION — when the param is one the active
  // quale's phase steps also write. `qset("palette", …)` under auto-phase is a
  // real fight; `qset("reactivity", …)` isn't, and blanket-yielding on it would
  // disarm the timer for no reason. The collision scan sits behind claim.live()
  // so a dense `.segment(16)` lane doesn't pay for it once the claim is settled.
  define('qset', (name, pat) => {
    const claim = yieldClaim('phase');
    const id = String(name);
    return lane(pat, (hap) => {
      if (!api.set(id, laneValue(hap))) return;
      if (claim.live() && api.phaseParams().includes(id)) claim();
    });
  });

  // Apply factory/user presets by name per event: qpreset("<default punchy>")
  // A preset writes the whole param set — including the mode/palette keys
  // auto-phase steps — so an applied preset claims the phase wheel too.
  define('qpreset', (pat) => {
    const claim = yieldClaim('phase');
    return lane(pat, (hap) => { if (api.preset(String(laneValue(hap))) !== null) claim(); });
  });

  // Step the active quale's phase per event; value is the direction (±1).
  // qphase("1").slow(4) → a phase step every 4th cycle. Claims only when a step
  // actually landed: on a quale with no phases the timer's period is armed
  // intent waiting for the next supporting quale, and a no-op lane hap has no
  // business disarming it.
  define('qphase', (pat) => {
    const claim = yieldClaim('phase');
    return lane(pat, (hap) => { if (api.phase(Number(laneValue(hap)) || 1)) claim(); });
  });

  // Saved shade fragments by name on the beat: qshade("<supernova 8k_intro_sk8>").
  // Only ever touches the shade quale: while another quale is up the name is
  // kept for when shade next comes up, so it sits beside quale("<null shade>")
  // without taking the stage. Claims nothing (it never swaps the quale).
  // Names are fuzzy: underscores stand for spaces, and a unique part will do ("sk8").
  define('qshade', (pat) =>
    lane(pat, (hap) => { api.shade(String(laneValue(hap)), { stage: false }); }));

  // Glitch mode rides a pattern: qglitch("mosh", "<off on off flip>")
  define('qglitch', (name, pat) =>
    lane(pat, (hap) => api.glitch(String(name), String(laneValue(hap)))));

  // Text to the Text quale (the text video-synth):
  // qtext("<VOID STAR one_more_time>"). Underscores render as spaces, so
  // phrases survive mini-notation tokenization. Addressed to the text quale
  // explicitly (unlike qset's active-quale target) so it can never scribble a
  // `text` param onto some other quale — while a different quale is active
  // it's a deliberate no-op, and the next hap after quale("text") lands
  // takes hold.
  define('qtext', (pat) =>
    lane(pat, (hap) => api.setParam?.('text', 'text', String(laneValue(hap)))));

  // Whole-looper transport on the beat: qloop("<play ~ ~ stop>"). play starts
  // every rig loop (on its own next snap boundary, like the rig's ▶); stop
  // stops them all. Takes that Strudel is playing as tape() samples aren't
  // rig loops and are left to the pattern.
  define('qloop', (pat) =>
    lane(pat, (hap) => {
      const v = laneValue(hap);
      const word = String(v).toLowerCase();
      if (v === 1 || v === true || word === 'play' || word === 'on' || word === '1') api.looper.play();
      else if (v === 0 || v === false || word === 'stop' || word === 'off' || word === '0') api.looper.stop();
      else qwarn(`[qualia] qloop: expected play / stop, got "${v}"`);
    }));

  // Generic escape hatch: qcall(v => qualia.blackout(v > 0), "0 1")
  define('qcall', (fn, pat) =>
    lane(pat, (hap) => { try { fn(laneValue(hap), hap); } catch (e) { qwarn('[qualia] qcall:', e); } }));

  // Non-dominant sibling of qcall — the pattern KEEPS sounding and the
  // callback rides along: s("bd*4").qtrig(() => qualia.phase())
  define('qtrig', (fn, pat) =>
    g.reify(pat).onTrigger(
      (...args) => atAudibleTime(args, (hap) => {
        try { fn(laneValue(hap), hap); } catch (e) { qwarn('[qualia] qtrig:', e); }
      }),
      false));

  // ── Stage console: qlog() now, pat.qlog() per event ──────────────────────
  // qlog(...) is a PLAIN global (not register()ed): its arguments are values
  // to print right now — `qlog(qualia.shades())` — not patterns to query. A
  // double-quoted "hello" still arrives mini-notated; stage-print prints a
  // pattern argument as its first cycle's values, so it reads as typed.
  defineFn('qlog', (...args) => api.log(...args));
  // pat.qlog() — chainable, KEEPS the audio (non-dominant, like qtrig): each
  // event's value prints on the stage console at its audible time.
  // pat.qlog(v => `kick ${v.n}`) formats the line yourself.
  const proto = g.Pattern?.prototype;
  if (proto && (!proto.qlog || proto.qlog.__qualiaBinding)) {
    proto.qlog = function qlog(fmt) {
      return this.onTrigger(
        (...args) => atAudibleTime(args, (hap) => {
          const v = laneValue(hap);
          let out = v;
          if (typeof fmt === 'function') {
            try { out = fmt(v, hap); } catch (e) { qwarn('[qualia] qlog:', e); return; }
          }
          _stagePrint?.print('hap', [out]);
        }),
        false);
    };
    proto.qlog.__qualiaBinding = true;
  } else if (proto) {
    console.warn('[qualia] strudel binding ".qlog" skipped — Pattern.qlog already defined');
  }

  // Transmit each hap's value through the modem as audible data (honest FSK by
  // default): modem("<voidstar qualia>").slow(2) chirps one word per cycle. The
  // modem makes its own sound in its private context, so this is a dominant
  // (silent-in-superdough) lane — stack it next to your pattern like quale().
  // For the dial/handshake one-shots use qcall(() => qualia.modem.connect(), …).
  define('modem', (pat) =>
    lane(pat, (hap) => api.modem.data(String(laneValue(hap)))));

  // ── Microtonal tuning helpers ─────────────────────────────────────────────
  // Unlike the lanes above these are SOUNDING transforms: they rewrite hap
  // values into a `freq` control, which superdough honors end-to-end on
  // synths and samples — no rig changes, arbitrary tunings. The math lives
  // in microtonal.js (node-testable; see scripts/check-qualia-edo.mjs).
  // Upstream Strudel is growing an `@strudel/edo` package; when the pinned
  // bundle ships one, define()'s no-clobber guard hands `edo` back to it.
  //
  // House rule holds here too: a bad spec or junk value warns once and
  // passes through — a live set must never throw out of a pattern callback.
  const _tuningWarned = new Set();
  const tuningWarn = (key, msg) => {
    if (_tuningWarned.has(key)) return;
    _tuningWarned.add(key);
    qwarn(`[qualia] ${msg}`);
  };

  // Prefer the bundle's own note-name parser when evalScope exposes one —
  // ours is the no-bundle fallback and agrees on standard names.
  const bundleNoteToMidi = typeof g.noteToMidi === 'function' ? g.noteToMidi : undefined;

  // Note-name → midi, null on junk — shared by cents + jitune.
  const toMidiSafe = (name) => {
    try {
      const m = bundleNoteToMidi ? bundleNoteToMidi(name) : noteNameToMidi(name);
      return Number.isFinite(m) ? m : null;
    } catch { return null; }
  };

  // The editor transpiles EVERY double-quoted string through mini-notation,
  // and mini SPLITS colon tokens — "c3:super" arrives as ['c3','super'],
  // "31:a3" as [31,'a3']. Without this rejoin the tuning helpers would see
  // garbage, warn once, and silently fall back to 12-TET — the worst kind
  // of microtonal bug: everything plays, nothing is in tune. Specs with
  // SPACES (custom tables, edoscale degree lists) can't survive mini
  // tokenization at all and must be single-quoted plain JS strings instead
  // (documented in qualia-code-api.md).
  const specString = (spec) => (Array.isArray(spec) ? spec.map(String).join(':') : spec);

  // Hap value → {freq} via `resolve(degree)`. Three incoming shapes: a plain
  // number/numeric string (from "0 8 18"), a control object from n()/note()
  // (spread it so chained .s()/.gain() keep merging; n/note are consumed —
  // left in place superdough would re-pitch or re-index off them), or junk
  // (pass through + one-time warn).
  const toFreqValue = (v, resolve, warnKey) => {
    const isObj = v && typeof v === 'object';
    const raw = isObj ? (v.n ?? v.note ?? v.value) : v;
    const num = (raw === null || raw === undefined || raw === '') ? NaN : Number(raw);
    if (!Number.isFinite(num)) {
      tuningWarn(`${warnKey}:${String(raw)}`, `${warnKey}: non-numeric degree ${JSON.stringify(raw ?? v)} — value passed through`);
      return v;
    }
    const freq = resolve(num);
    if (!isObj) return { freq };
    const out = { ...v };
    delete out.n; delete out.note; delete out.value;
    out.freq = freq;
    return out;
  };

  // Values are N-EDO step degrees → freq: n("0 8 18 26 31").edo(31)
  // Spec packs divisions + optional root: 31 | "31:a3" | "19:440"
  // (root defaults to c4; degrees may be negative, ≥ N, or fractional).
  define('edo', (spec, pat) => {
    spec = specString(spec);
    const parsed = parseEdoSpec(spec, bundleNoteToMidi);
    if (!parsed) {
      tuningWarn(`edo:${spec}`, `edo("${spec}"): bad spec (want N | "N:root") — pattern unchanged`);
      return g.reify(pat);
    }
    const { n, rootHz } = parsed;
    return g.reify(pat).withValue((v) =>
      toFreqValue(v, (deg) => edoFreq(rootHz, n, deg), 'edo'));
  });

  // Values index a degree SUBSET of an EDO, wrapping by octave — a mode
  // carved out of the tuning: n("0 1 2 4 6").edoscale("31:c4:0 5 10 13 18 23 28")
  // Index 7 of a 7-note subset = subset[0] an octave up; negatives wrap down.
  define('edoscale', (spec, pat) => {
    spec = specString(spec);
    const parsed = parseEdoSpec(spec, bundleNoteToMidi);
    if (!parsed || !parsed.degrees) {
      tuningWarn(`edoscale:${spec}`, `edoscale("${spec}"): bad spec (want "N:root:d0 d1 …") — pattern unchanged`);
      return g.reify(pat);
    }
    const { n, rootHz, degrees } = parsed;
    return g.reify(pat).withValue((v) =>
      toFreqValue(v, (i) => edoFreq(rootHz, n, scaleDegree(degrees, n, i)), 'edoscale'));
  });

  // Values are just-intonation ratios against a root → freq:
  // ji("a3", "1 5:4 3:2 2"). COLON form inside mini strings — `/` is the
  // slow operator there ("5/4" = pure(5) over 4 cycles); plain-JS strings
  // and numbers can use whatever parseRatio takes ("5/4", 1.25, "5:4").
  // Named `ji`, not `ratio` — the 1.3.0 bundle already owns a `ratio()`
  // (value → number conversion, no root/freq semantics) and define() would
  // rightly refuse to shadow it.
  define('ji', (root, pat) => {
    root = specString(root);
    const rootHz = parseRoot(root, bundleNoteToMidi);
    if (rootHz === null) {
      tuningWarn(`ji:${root}`, `ji("${root}"): bad root (want note name or Hz) — pattern unchanged`);
      return g.reify(pat);
    }
    return g.reify(pat).withValue((v) => {
      let base = null;
      let r;
      if (Array.isArray(v)) {
        // Mini's colon token: "3:2" parses to [3, 2] in the 1.3.0 bundle.
        r = parseRatio(v);
      } else if (v && typeof v === 'object') {
        base = { ...v };
        // Fallback shape against bundle drift: an {s, n} pair (the same
        // channel s("bd:3") rides) — numeric s/n reads as num:den. A real
        // sound name in s stays untouched by the Number guard below.
        if (base.s !== undefined && base.n !== undefined && Number.isFinite(Number(base.s))) {
          r = parseRatio(base);
          delete base.s; delete base.n;
        } else {
          r = parseRatio(base.value ?? base.n ?? base.note);
          delete base.value; delete base.n; delete base.note;
        }
      } else {
        r = parseRatio(v);
      }
      if (!Number.isFinite(r)) {
        tuningWarn(`ji-val:${String(v)}`, `ji: unreadable ratio ${JSON.stringify(v)} — value passed through`);
        return v;
      }
      const freq = rootHz * r;
      return base ? { ...base, freq } : { freq };
    });
  });

  // Cent offsets on ALREADY-PITCHED values — chain it after the pitch is
  // resolved: note("c3 e3 g3").cents("<0 -14 14>"). A {freq} scales by
  // 2^(c/1200); a numeric note/n shifts by c/100 (superdough takes
  // fractional note numbers); a note NAME is converted to midi first; a
  // bare number is treated as note-ish (+c/100).
  define('cents', (offset, pat) => {
    const c = Number(offset);
    if (!Number.isFinite(c)) {
      tuningWarn(`cents:${offset}`, `cents(${JSON.stringify(offset)}): non-numeric offset — pattern unchanged`);
      return g.reify(pat);
    }
    const factor = centsFactor(c);
    return g.reify(pat).withValue((v) => {
      if (v && typeof v === 'object') {
        const out = { ...v };
        // freq("440") stores the value as a STRING — coerce before scaling.
        const f = out.freq !== undefined ? Number(out.freq) : NaN;
        if (Number.isFinite(f)) { out.freq = f * factor; return out; }
        const key = out.note !== undefined ? 'note' : (out.n !== undefined ? 'n' : null);
        if (key) {
          const cur = out[key];
          const midi = typeof cur === 'number' ? cur : toMidiSafe(String(cur));
          if (midi !== null) { out[key] = midi + c / 100; return out; }
        }
        tuningWarn('cents:unpitched', 'cents: value has no freq/note/n to detune — passed through');
        return v;
      }
      const num = Number(v);
      if (Number.isFinite(num)) return num + c / 100;
      const midi = toMidiSafe(String(v));
      if (midi !== null) return midi + c / 100;
      tuningWarn(`cents-val:${String(v)}`, `cents: unpitched value ${JSON.stringify(v)} — passed through`);
      return v;
    });
  });

  // Retune ALREADY-PITCHED values to just intonation — the chord()/voicing()
  // companion: chord("<C^7 Dm7 G7>").voicing().jitune("c3").s("piano").
  // Each note's pitch class snaps to a 12-entry ratio table over the root
  // (only the root's pitch CLASS matters — its octave falls out of the
  // math). Spec: "c3" = 5-limit table, "c3:7" = septimal tritone + harmonic
  // seventh, "meantone" = bare table name (root defaults to C),
  // "c3:1 16:15 9:8 …" = custom 12-ratio table. Fixed-root JI:
  // chords ring pure against the root; some internal fifths carry the
  // syntonic comma — that's the physics, not a bug. A prior .cents() detune
  // survives (fractional midi re-applies on top of the snapped ratio).
  // Bypass tokens: values pass through untouched — plain 12-TET equal
  // temperament. Because register() patterns the spec arg, the tuning
  // itself can ride a pattern: .jitune("<c3 a3 off>") retunes to C, then
  // A, then back to equal temper per cycle. (Use "off", not "~" — a mini
  // rest means NO spec event, which silences the join for that cycle
  // instead of bypassing.)
  //
  // Chord-tracking root — .jitune("chord") / .jitune("chord:meantone"):
  // the root follows the chord each note came from (the symbol is stashed
  // through voicing() under `qchord` — see the wrapper below), so every
  // chord rings pure against its OWN root instead of one fixed drone root.
  // Adaptive JI's trade: chord-to-chord root motion is 12-TET while the
  // inside of each chord is pure. A chord-symbol spec works too —
  // .jitune(chordz) retunes to each chord's root as the pattern plays
  // (5-limit; per-symbol tables via "Em7:harm" strings).
  const JITUNE_OFF = new Set(['off', 'et', 'equal', '-', 'none']);
  // Retune one hap value against a resolved tuning; `rootOf` picks the
  // root per value (fixed for normal specs, per-chord for "chord:…").
  const jituneValue = (v, rootOf, ratios) => {
    if (v && typeof v === 'object') {
      const out = { ...v };
      const raw = out.note ?? out.n ?? out.value;
      const midi = typeof raw === 'number' ? raw : toMidiSafe(String(raw));
      if (midi === null || !Number.isFinite(midi)) {
        tuningWarn('jitune:unpitched', 'jitune: value has no note/n to retune — passed through');
        return v;
      }
      const root = rootOf(v);
      if (!root) return v;
      delete out.note; delete out.n; delete out.value; delete out.qchord;
      out.freq = jiRetune(root.rootHz, root.rootMidi, ratios, midi);
      return out;
    }
    const num = Number(v);
    const midi = (v !== '' && v !== null && Number.isFinite(num)) ? num : toMidiSafe(String(v));
    if (midi === null || !Number.isFinite(midi)) {
      tuningWarn(`jitune-val:${String(v)}`, `jitune: unpitched value ${JSON.stringify(v)} — passed through`);
      return v;
    }
    const root = rootOf(null);
    if (!root) return v;
    return { freq: jiRetune(root.rootHz, root.rootMidi, ratios, midi) };
  };
  define('jitune', (spec, pat) => {
    spec = specString(spec);
    if (typeof spec === 'string' && JITUNE_OFF.has(spec.trim().toLowerCase())) return g.reify(pat);
    // "chord" / "chord:<table>" — per-note root from the stashed symbol.
    const chordMode = typeof spec === 'string' && /^chord(:|$)/i.test(spec.trim());
    if (chordMode) {
      const tail = spec.trim().slice('chord'.length).replace(/^:/, '').trim();
      const base = parseTuneSpec(tail === '' ? 'c' : `c:${tail}`, bundleNoteToMidi);
      if (!base) {
        tuningWarn(`jitune:${spec}`, `jitune("${spec}"): bad table (want "chord", "chord:meantone" or "chord:<12 ratios>") — pattern unchanged`);
        return g.reify(pat);
      }
      const rootCache = new Map();
      const rootOf = (v) => {
        const sym = v ? v.qchord : undefined;
        if (typeof sym !== 'string' || sym === '') {
          tuningWarn('jitune:no-chord', 'jitune("chord:…"): value carries no chord — build the pattern from chord().voicing() — passed through');
          return null;
        }
        let root = rootCache.get(sym);
        if (root === undefined) {
          const p = parseTuneSpec(sym, bundleNoteToMidi);
          root = p ? { rootHz: p.rootHz, rootMidi: p.rootMidi } : null;
          if (!root) tuningWarn(`jitune:chord:${sym}`, `jitune("chord:…"): unparseable chord "${sym}" — passed through`);
          rootCache.set(sym, root);
        }
        return root;
      };
      return g.reify(pat).withValue((v) => jituneValue(v, rootOf, base.ratios));
    }
    const parsed = parseTuneSpec(spec, bundleNoteToMidi);
    if (!parsed) {
      tuningWarn(`jitune:${spec}`, `jitune("${spec}"): bad spec (want "root", "root:7", "meantone", "chord:…" or "root:<12 ratios>") — pattern unchanged`);
      return g.reify(pat);
    }
    const fixed = { rootHz: parsed.rootHz, rootMidi: parsed.rootMidi };
    return g.reify(pat).withValue((v) => jituneValue(v, () => fixed, parsed.ratios));
  });

  // The pinned bundle's voicing() destructures `chord` OUT of the value
  // before emitting notes (verified against the @strudel/repl 1.3.0 dist),
  // so by jitune time a note no longer knows which chord voiced it. Wrap
  // the Pattern method to stash the symbol under `qchord`, which rides the
  // ...rest spread onto every emitted note (superdough ignores unknown
  // keys) and is consumed by jitune above. No-op for values without a
  // chord; guarded so a bundle-shape change can never take voicing() down
  // mid-set. (The standalone `voicing(pat)` global bypasses the wrapper —
  // every documented use is the .voicing() method form.)
  try {
    const proto = g.Pattern?.prototype;
    if (proto && typeof proto.voicing === 'function' && !proto.voicing.__qualiaChordStash) {
      const origVoicing = proto.voicing;
      const wrapped = function (...args) {
        const stashed = this.withValue((v) => {
          if (typeof v === 'string') return { chord: v, qchord: v };
          if (v && typeof v === 'object' && v.chord != null && v.qchord === undefined) {
            return { ...v, qchord: v.chord };
          }
          return v;
        });
        return origVoicing.apply(stashed, args);
      };
      wrapped.__qualiaChordStash = true;
      proto.voicing = wrapped;
    }
  } catch (e) {
    console.warn('[qualia] voicing chord-stash wrapper skipped:', e);
  }

  console.log('[qualia] strudel bindings registered: quale, qshade, qset, qpreset, qphase, qglitch, qtext, qcall, qtrig, qlog, qloop, track, tape, _wave, _rigscope, aether, edo, edoscale, ji, cents, jitune');
  return true;
}

function installStrudelBindings(api, hooks) {
  if (_strudelBindingsInstalled) return;
  if (tryRegisterStrudelBindings(api, hooks)) { _strudelBindingsInstalled = true; return; }
  if (_bindPollT) return;
  // Strudel lazy-loads on first panel open; poll until its globals appear.
  // Two typeof checks per tick — negligible even if the panel never opens.
  _bindPollT = setInterval(() => {
    if (tryRegisterStrudelBindings(api, hooks)) {
      _strudelBindingsInstalled = true;
      clearInterval(_bindPollT);
      _bindPollT = null;
    }
  }, 400);
}
