// The Guardian quale's ears (src/lib/qualia/fx/guardian/brain.js), played
// simulated music and held to what they promise: every kick heard once, in the
// frame it arrives in; the tempo found within a few beats and kept; a beat grid
// that never steps back or jumps; builds and drops where the music has them and
// nowhere else; an idle clock in silence; the same picture at any frame rate;
// nothing allocated per step. And what the picture is given to hear
// (guardian/senses.js): the grid kept through a breakdown, a quiet source and
// a hot one alike, a picture that stays alive under sound that is barely
// there, nothing at all when the picture is told not to listen.
//
//   node scripts/check-qualia-guardian-ears.mjs          the essentials, a few seconds, one line
//   node scripts/check-qualia-guardian-ears.mjs --full   every tempo, kick pattern, detector preset and
//                                                        frame rate, with tables (minutes)
//   … -v            the tables of what was run, and every failure (not only the first 60)
//   … --only=A,B4   some sections, whole
// Exit code 1 if anything fails.
//
// Two kinds of source (below, "the sound"):
//   per frame   the audio frame is computed once per rendered frame
//   app         the app's own cadence: its band and beat detector ticking 60 times a second,
//               drawn at 144 / 60 fps or under a frame cap of 30 / 15
//
// Sections: A audio made once per frame · B the app's cadence (B8 = every tempo 80…174, B9 = syncopated
// patterns, B10 = ten-minute soaks, B11 = the top edge of the range, B12 = the other detector presets) ·
// C spectrum and robustness · D allocation (read off the source; with --full also measured, in a child
// process) · E what the picture hears ·
// the locking summary. The essentials are A, B1, B2, B5, B6, C, D and E, each at 126 bpm and two frame rates.
// Columns of the tables: kick / snare / hat = edges the brain raised / hits that happened (after the
// brain's first step); bpm = range once settled; lock = beats from the first kick to beatConf ≥ 0.5;
// 2% = beats from the first kick until bpm is inside ±2% of the truth for good; phase ms = mean / worst
// error of the predicted beat against the true one, once settled (negative = the grid is late).
import { readFileSync } from 'node:fs';
import v8 from 'node:v8';
import vm from 'node:vm';
import inspector from 'node:inspector';
import { PerformanceObserver } from 'node:perf_hooks';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { NSPEC } from '../src/lib/qualia/fx/guardian/kit.js';
import { makeBrain, DEFAULTS } from '../src/lib/qualia/fx/guardian/brain.js';
import { makeSenses } from '../src/lib/qualia/fx/guardian/senses.js';

// ── the sound ──
// Stand-ins for what feeds a quale its audio. The app's side mirrors the app,
// line for line where it matters: the band and beat detector is tick() in
// src/lib/qualia/audio.js with the presets of src/lib/qualia/presets.js, the
// cadence (the detector on a 60 Hz gate, the frame cap, field.dt cut short
// after a stall) is frameBody() in src/lib/qualia/core.js. When either changes,
// this has to follow, or these checks say nothing about the app.
function emptyFrame() {
  return {
    bands: { bass: 0, mids: 0, highs: 0, total: 0 },
    beat: { active: false, pulse: 0 },
    mids: { active: false, pulse: 0 },
    highs: { active: false, pulse: 0 },
    rms: 0, spectrum: null, waveform: null,
  };
}

// ── a source that makes its audio once per rendered frame ──
// profile: 'steady' | 'song' (8 bars of groove, 4 of breakdown with the highs
// climbing, 4 louder than before) | 'pad' | 'silence'. An onset's flag is up
// for the frame its hit falls in; pulses halve every 0.18 s.
// opts.half: a detector that only fires on every other kick (the flag and the
// pulse; the band levels still carry every kick).
function makeFrameSource(prof = 'steady', bpm = 126, opts = {}) {
  const spectrum = new Uint8Array(opts.bins || 512), waveform = new Uint8Array(1024).fill(128);   // (the ears do not read the waveform)
  const nb = spectrum.length;
  const tilt = Float64Array.from(spectrum, (_, i) => Math.pow(1 - i / (nb - 1), 1.6));
  let lastBeatIdx = -1;
  const truth = { kick: [], snare: [], hat: [], beatAt: (t) => t * bpm / 60, bpm };
  let prevSn = false, prevHat = false;
  const c01 = (x) => Math.min(1, Math.max(0, x));
  function synth(a, t, dt) {
    let kickOn = prof === 'steady' || prof === 'song';
    let energy = prof === 'silence' ? 0 : 1, rise = 0;
    const beatPos = t * bpm / 60;
    if (prof === 'song') {
      const bar = Math.floor(beatPos / 4) % 16;
      if (bar >= 8 && bar < 12) { kickOn = false; rise = (beatPos / 4 % 16 - 8) / 4; energy = 0.45 + 0.35 * rise; }
      else if (bar >= 12) energy = 1.25;
    }
    if (prof === 'pad') energy = 0.55 + 0.3 * Math.sin(t * 0.21);
    const ph = beatPos % 1;
    const kick = kickOn ? Math.exp(-ph * 7.0) : 0;
    const hatPh = (beatPos + 0.5) % 1;
    const hat = prof === 'silence' || prof === 'pad' ? 0 : Math.exp(-hatPh * 14.0) * (0.6 + 0.6 * rise);
    const beatIdx = Math.floor(beatPos);
    let onset = kickOn && beatIdx !== lastBeatIdx;
    lastBeatIdx = beatIdx;
    if (onset && opts.half && (beatIdx & 1)) onset = false;
    const bass = energy * (0.26 + 0.14 * Math.sin(t * 0.7)) + 0.52 * kick * energy;
    const mids = energy * (0.30 + 0.16 * Math.sin(t * 0.43 + 1.0));
    const highs = energy * (0.16 + 0.10 * Math.sin(t * 1.9)) + 0.30 * hat + 0.35 * rise;
    a.bands.bass = c01(bass); a.bands.mids = c01(mids); a.bands.highs = c01(highs);
    a.bands.total = (a.bands.bass + a.bands.mids + a.bands.highs) / 3;
    a.beat.active = onset; a.beat.pulse = onset ? 1 : a.beat.pulse * Math.pow(0.5, dt / 0.18);
    const snare = prof === 'steady' || (prof === 'song' && kickOn) ? (beatIdx % 2 === 1 && ph < 0.04) : false;
    a.mids.active = snare; a.mids.pulse = snare ? 1 : a.mids.pulse * Math.pow(0.5, dt / 0.18);
    const hatOn = hat > 0.9 && hatPh < 0.05;
    a.highs.active = hatOn; a.highs.pulse = hatOn ? 1 : a.highs.pulse * Math.pow(0.5, dt / 0.18);
    a.rms = c01(0.9 * a.bands.total + 0.25 * kick * energy);
    for (let i = 0; i < nb; i++) {
      const x = i / (nb - 1);
      const j = nb === 512 ? i : Math.floor(i * 512 / nb);
      let v = energy * (0.55 * tilt[i] + 0.10) * (0.72 + 0.28 * Math.sin(t * (1.3 + (j % 7) * 0.31) + j * 0.37));
      if (j < 12) v += kick * energy * (1 - j / 12) * 0.9;
      if (j > 180) v += hat * 0.45 * (1 - Math.abs(x - 0.6));
      spectrum[i] = Math.min(255, Math.max(0, v * 255)) | 0;
    }
    a.spectrum = prof === 'silence' ? null : spectrum;
    a.waveform = prof === 'silence' ? null : waveform;
    // what a listener to this frame stream can be held to: one event per run of `active`
    if (onset) truth.kick.push(t);
    if (snare && !prevSn) truth.snare.push(t);
    if (hatOn && !prevHat) truth.hat.push(t);
    prevSn = snare; prevHat = hatOn;
  }
  return { synth, truth, setProfile(p, b) { prof = p; if (b) bpm = b; } };
}

// Calls onFrame(frame, dt, t) at a fixed step. hitch: { at: seconds, dt: seconds } puts in one long step.
function runFrames(source, { dt, dur, hitch = null, t0 = 0 }, onFrame) {
  const frame = emptyFrame();
  let t = t0, hit = false;
  while (t < dur - 1e-9) {
    let d = dt;
    if (hitch && !hit && t >= hitch.at) { d = hitch.dt; hit = true; }
    t += d;
    source.synth(frame, t, d);
    onFrame(frame, d, t);
  }
}

// ── music, as the app's analyser sees it ──
// Events are { t, a } (seconds, amplitude). Levels are in "band units": the
// 0..1 average of a band's dB-scaled analyser bytes, which is what audio.js
// averages and thresholds.
const K = (x, tau) => (x < 0 ? 0 : (1 - Math.exp(-x / 0.004)) * Math.exp(-x / tau));

function sumEnv(ev, t, tau, span) {
  // events are time-sorted; only those within `span` seconds matter
  let s = 0;
  for (let i = ev.length - 1; i >= 0; i--) {
    const x = t - ev[i].t;
    if (x < 0) continue;
    if (x > span) break;
    s += ev[i].a * K(x, tau);
  }
  return s;
}

/**
 * score: {
 *   kicks, snares, hats: [{t, a}],
 *   level(t) -> { bass, mids, highs, gain }   slow floors (0..1) and a master gain,
 *   kickTau (s, default 0.11), beatAt(t) -> true beat position (for phase checks)
 * }
 */
function makeMusic(score, { bins = 512 } = {}) {
  const kTau = score.kickTau || 0.11;
  const raw = { bass: 0, mids: 0, highs: 0, snare: 0, rms: 0 };
  const spectrum = new Uint8Array(bins), waveform = new Uint8Array(bins * 2);
  const lv = { bass: 0, mids: 0, highs: 0, gain: 1 };
  function at(t) {
    const L = score.level ? score.level(t, lv) || lv : lv;
    const g = L.gain == null ? 1 : L.gain;
    const k = sumEnv(score.kicks, t, kTau, 1.2);
    const kc = sumEnv(score.kicks, t, 0.025, 0.3);
    const s = sumEnv(score.snares, t, 0.075, 0.8);
    const h = sumEnv(score.hats, t, 0.04, 0.5);
    raw.bass = g * (L.bass + 0.42 * k + 0.03 * s);
    raw.mids = g * (L.mids + 0.07 * kc + 0.28 * s);
    raw.snare = g * (0.85 * L.mids + 0.05 * kc + 0.38 * s);
    raw.highs = g * (L.highs + 0.03 * kc + 0.12 * s + 0.25 * h);
    raw.rms = Math.min(1, g * (0.30 * L.bass + 0.25 * L.mids + 0.10 * L.highs + 0.22 * k + 0.12 * s + 0.05 * h));
    return raw;
  }
  // The analyser's byte spectrum for the already-smoothed band levels.
  function fillSpectrum(sm, t) {
    const n = spectrum.length, sc = n / 512;
    for (let i = 0; i < n; i++) {
      const j = i / sc;                               // position in 512-bin units (46.9 Hz per bin)
      let v;
      if (j < 6) v = sm.bass * (1.0 - 0.04 * j);
      else if (j < 86) v = sm.mids * (1.05 - 0.45 * (j - 6) / 80) + sm.bass * 0.5 * Math.exp(-(j - 6) / 5);
      else if (j < 256) v = sm.highs * (1.1 - 0.5 * (j - 86) / 170) + sm.mids * 0.4 * Math.exp(-(j - 86) / 20);
      else v = sm.highs * 0.6 * Math.exp(-(j - 256) / 40);
      v *= 0.86 + 0.14 * Math.sin(t * (1.1 + (i % 5) * 0.37) + i * 0.71);
      spectrum[i] = v <= 0 ? 0 : v >= 1 ? 255 : (v * 255) | 0;
    }
    for (let i = 0; i < waveform.length; i++) waveform[i] = 128 + (sm.rms * 100 * Math.sin(i * 0.05 + t * 9)) | 0;
  }
  return { at, fillSpectrum, spectrum, waveform, score };
}

// ── the app's detector: tick() in audio.js, with the presets of presets.js ──
const PRESETS = {
  default: { gain: 1.0, ema: 0.30, thresh: 1.30, cooldown: 500 },
  ambient: { gain: 1.0, ema: 0.18, thresh: 1.22, cooldown: 420 },
  acoustic: { gain: 1.0, ema: 0.20, thresh: 1.20, cooldown: 460 },
  edm: { gain: 1.0, ema: 0.34, thresh: 1.32, cooldown: 240 },
  metal: { gain: 1.0, ema: 0.45, thresh: 1.55, cooldown: 110 },
};

function makeEngine(preset = 'default', { smoothing = 0.40 } = {}) {
  const p = typeof preset === 'string' ? PRESETS[preset] : preset;
  const gain = p.gain, alpha = p.ema, beatThresh = p.thresh, beatCooldown = p.cooldown;
  const BAND_CEILING = 0.65, BEAT_DELTA_BASS = 0.06, BEAT_DELTA_HIGHS = 0.04;
  const SNARE_FLUX_THRESH = 0.018, KICK_FLUX_THRESH = 0.025, SNARE_BASS_RATIO = 0.55, HIGHS_BASS_RATIO = 0.45;
  const frame = emptyFrame();
  let bassAvg = 0, highsAvg = 0, snareFastEma = 0, snareSlowEma = 0, bassFastEma = 0, bassSlowEma = 0;
  let lastBeatMs = 0, lastMidsMs = 0, lastHighsMs = 0;
  const sm = { bass: 0, mids: 0, highs: 0, snare: 0, rms: 0 };      // the analyser's own smoothing
  const fires = { kick: [], snare: [], hat: [] };
  const ema = (prev, target, a) => prev + (target - prev) * a;

  /** music: a makeMusic() object, or null for "no sources" (audio off). */
  function tick(dt, nowMs, t, music) {
    const decay = Math.pow(0.001, dt);
    frame.beat.pulse *= decay; frame.mids.pulse *= decay; frame.highs.pulse *= decay;
    if (!music) {
      // sources.size === 0 → resetState() happened on removal
      frame.beat.active = frame.mids.active = frame.highs.active = false;
      frame.bands.bass = frame.bands.mids = frame.bands.highs = frame.bands.total = 0;
      frame.rms = 0; frame.spectrum = null; frame.waveform = null;
      bassAvg = highsAvg = 0; snareFastEma = snareSlowEma = 0;
      sm.bass = sm.mids = sm.highs = sm.snare = sm.rms = 0;
      return;
    }
    const r = music.at(t);
    sm.bass = smoothing * sm.bass + (1 - smoothing) * r.bass;
    sm.mids = smoothing * sm.mids + (1 - smoothing) * r.mids;
    sm.highs = smoothing * sm.highs + (1 - smoothing) * r.highs;
    sm.snare = smoothing * sm.snare + (1 - smoothing) * r.snare;
    sm.rms = r.rms;
    music.fillSpectrum(sm, t);
    frame.spectrum = music.spectrum; frame.waveform = music.waveform;

    const rawBassPre = sm.bass * gain, rawMidsPre = sm.mids * gain, rawHighsPre = sm.highs * gain, rawSnarePre = sm.snare * gain;
    const rawBass = Math.min(rawBassPre, 1), rawMids = Math.min(rawMidsPre, 1), rawHighs = Math.min(rawHighsPre, 1);
    frame.bands.bass = ema(frame.bands.bass, rawBass, alpha);
    frame.bands.mids = ema(frame.bands.mids, rawMids, alpha);
    frame.bands.highs = ema(frame.bands.highs, rawHighs, alpha);
    frame.bands.total = ema(frame.bands.total, (rawBass + rawMids + rawHighs) / 3, alpha);
    frame.rms = sm.rms;

    bassAvg = 0.90 * bassAvg + 0.10 * rawBassPre;
    highsAvg = 0.88 * highsAvg + 0.12 * rawHighsPre;
    snareFastEma = 0.55 * snareFastEma + 0.45 * rawSnarePre;
    snareSlowEma = 0.94 * snareSlowEma + 0.06 * rawSnarePre;
    bassFastEma = 0.55 * bassFastEma + 0.45 * rawBassPre;
    bassSlowEma = 0.94 * bassSlowEma + 0.06 * rawBassPre;
    const bassFloor = Math.min(bassAvg, BAND_CEILING);
    const highsFloor = Math.min(highsAvg, BAND_CEILING);
    const now = nowMs;

    const bassFlux = bassFastEma - bassSlowEma;
    frame.beat.active = bassFlux > KICK_FLUX_THRESH
      && rawBassPre > bassFloor * beatThresh
      && rawBassPre > bassFloor + BEAT_DELTA_BASS
      && rawBassPre > 0.04
      && now - lastBeatMs > beatCooldown;
    if (frame.beat.active) { lastBeatMs = now; frame.beat.pulse = 1; bassSlowEma = bassFastEma; fires.kick.push(t); }

    const midCooldown = beatCooldown * 0.65;
    const snareFlux = snareFastEma - snareSlowEma;
    const midsDominant = rawMidsPre >= rawBassPre * SNARE_BASS_RATIO;
    frame.mids.active = snareFlux > SNARE_FLUX_THRESH && rawSnarePre > 0.03 && midsDominant && now - lastMidsMs > midCooldown;
    if (frame.mids.active) { lastMidsMs = now; frame.mids.pulse = 1; snareSlowEma = snareFastEma; fires.snare.push(t); }

    const hiThresh = beatThresh * 0.88;
    const hiCooldown = beatCooldown * 0.45;
    const highsDominant = rawHighsPre >= rawBassPre * HIGHS_BASS_RATIO;
    frame.highs.active = rawHighsPre > highsFloor * hiThresh && rawHighsPre > highsFloor + BEAT_DELTA_HIGHS
      && rawHighsPre > 0.04 && highsDominant && now - lastHighsMs > hiCooldown;
    if (frame.highs.active) { lastHighsMs = now; frame.highs.pulse = 1; fires.hat.push(t); }
  }
  return { frame, tick, fires };
}

// ── the app's frame loop: frameBody() in core.js ──
/**
 * cfg: { display: rAF Hz, cap: viz fps cap (0 = none), react: reactivity Hz (60),
 *        dur: seconds, hitches: [{ at, ms }], musicAt(t) -> makeMusic() object | null,
 *        reactSmooth: 0..1 (the app's global "react smooth") }
 * onFrame(frame, field.dt, field.time) is called once per rendered frame.
 */
function runApp(engine, cfg, onFrame) {
  const display = cfg.display || 60, cap = cfg.cap || 0, react = cfg.react == null ? 60 : cfg.react;
  const rafMs = 1000 / display;
  const reactFrameMs = react > 0 ? 1000 / react : 0;
  const gateMs = cap > 0 ? 1000 / cap : 0;
  const startMs = 20000;                       // performance.now() is never near 0 in a page
  let now = startMs, lastMs = startMs, lastReactMs = startMs, lastRenderMs = startMs, tickMsEma = 1000 / 60;
  const hitches = (cfg.hitches || []).slice().sort((a, b) => a.at - b.at);
  let hi = 0;
  const amt = Math.max(0, Math.min(1, cfg.reactSmooth || 0));
  const tau = amt * (0.15 + 0.45 * amt);
  const smB = { bass: 0, mids: 0, highs: 0, total: 0, rms: 0 };
  let primed = false;
  const frame = engine.frame;
  while ((now - startMs) / 1000 < cfg.dur) {
    now += rafMs;
    if (hi < hitches.length && (now - startMs) / 1000 >= hitches[hi].at) { now += hitches[hi].ms; hi++; }
    const dtRaw = (now - lastMs) / 1000;
    const dt = Math.min(dtRaw, 0.05);
    lastMs = now;
    tickMsEma += (dt * 1000 - tickMsEma) * 0.1;
    const time = (now - startMs) / 1000;
    const slop = Math.min(3, tickMsEma * 0.25);
    if (reactFrameMs <= 0 || (now - lastReactMs) >= reactFrameMs - slop) {
      const rdt = Math.min((now - lastReactMs) / 1000, 0.05);
      lastReactMs = now;
      engine.tick(rdt, now, time, cfg.musicAt ? cfg.musicAt(time) : cfg.music || null);
      if (tau > 0) {
        const b = frame.bands;
        if (!primed) { smB.bass = b.bass; smB.mids = b.mids; smB.highs = b.highs; smB.total = b.total; smB.rms = frame.rms; primed = true; }
        const k = 1 - Math.exp(-rdt / tau);
        smB.bass += (b.bass - smB.bass) * k; b.bass = smB.bass;
        smB.mids += (b.mids - smB.mids) * k; b.mids = smB.mids;
        smB.highs += (b.highs - smB.highs) * k; b.highs = smB.highs;
        smB.total += (b.total - smB.total) * k; b.total = smB.total;
        smB.rms += (frame.rms - smB.rms) * k; frame.rms = smB.rms;
      }
    }
    if (gateMs > 0 && (now - lastRenderMs) < gateMs - slop) continue;
    const renderDt = (now - lastRenderMs) / 1000;
    const maxStep = Math.max(0.1, (gateMs / 1000) * 1.5);
    const fdt = Math.min(renderDt, maxStep);
    lastRenderMs = now;
    onFrame(frame, fdt, time);
  }
}

// ── scores ──
/**
 * A pattern-based score. sections: [{ beats, bpm, kick: [beat offsets within a bar of 4] | null,
 *   snare: [...], hat: [...], level: { bass, mids, highs }, gain, rise: 0|1 (highs ramp), kickAmp }]
 * Tempo may differ per section (a tempo change). Returns the score plus the
 * true beat map.
 */
function buildScore(sections, { kickTau = 0.11, loops = 1, jitter = 0, drop = 0, seed = 1 } = {}) {
  let s = (seed * 2654435761) >>> 0;
  const rnd = () => { s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; };
  const kicks = [], snares = [], hats = [], segs = [];
  let t = 0, beat0 = 0;
  for (let L = 0; L < loops; L++) {
    for (const sec of sections) {
      const P = 60 / sec.bpm;
      const seg = { t0: t, t1: t + sec.beats * P, beat0, P, sec };
      segs.push(seg);
      const put = (arr, pat, amp) => {
        if (!pat) return;
        for (let bar = 0; bar * 4 < sec.beats; bar++) {
          for (const e of pat) {
            // an entry is a beat offset, or [offset, relative strength] (a ghost note)
            const off = typeof e === 'number' ? e : e[0], rel = typeof e === 'number' ? 1 : e[1];
            const b = bar * 4 + off;
            if (b >= sec.beats) continue;
            if (drop > 0 && arr === kicks && rnd() < drop) continue;
            const j = jitter > 0 ? (rnd() * 2 - 1) * jitter : 0;
            arr.push({ t: t + b * P + j, a: (amp == null ? 1 : amp) * rel });
          }
        }
      };
      put(kicks, sec.kick, sec.kickAmp);
      put(snares, sec.snare, sec.snareAmp);
      put(hats, sec.hat, sec.hatAmp);
      t = seg.t1; beat0 += sec.beats;
    }
  }
  const byT = (a, b) => a.t - b.t;
  kicks.sort(byT); snares.sort(byT); hats.sort(byT);
  const segAt = (tt) => {
    for (let i = segs.length - 1; i >= 0; i--) if (tt >= segs[i].t0) return segs[i];
    return segs[0];
  };
  const score = {
    kicks, snares, hats, kickTau, segs, dur: t,
    beatAt(tt) { const g = segAt(tt); return g.beat0 + (tt - g.t0) / g.P; },
    bpmAt(tt) { return segAt(tt).sec.bpm; },
    sectionAt(tt) { return segAt(tt); },
    level(tt, out) {
      const g = segAt(tt), sec = g.sec, u = Math.min(1, Math.max(0, (tt - g.t0) / (g.t1 - g.t0)));
      const lv = sec.level || {};
      const rise = sec.rise ? u : 0;
      out.bass = (lv.bass == null ? 0.30 : lv.bass) * (1 + 0.10 * Math.sin(tt * 0.7));
      out.mids = (lv.mids == null ? 0.30 : lv.mids) * (1 + 0.12 * Math.sin(tt * 0.43 + 1.0)) + 0.10 * rise;
      out.highs = (lv.highs == null ? 0.15 : lv.highs) * (1 + 0.15 * Math.sin(tt * 1.9)) + 0.30 * rise;
      out.gain = sec.gain == null ? 1 : sec.gain;
      return out;
    },
  };
  return score;
}

const FOUR = [0, 1, 2, 3];
const BACKBEAT = [1, 3];
const OFFBEATS = [0.5, 1.5, 2.5, 3.5];

const FULL = process.argv.includes('--full');
const VERBOSE = process.argv.includes('-v');
// --only=A,B4,D runs some sections, whole (for working on one); --alloc-probe is the child process of section D
const ONLY = (process.argv.find((x) => x.startsWith('--only=')) || '').slice(7).split(',').filter(Boolean);
const WHOLE = FULL || ONLY.length > 0;
// The essentials (what runs without --full): these sections, each cut down to the cases `few` picks.
const ESSENTIAL = ['A', 'B1', 'B2', 'B5', 'B6', 'C', 'D', 'E'];
const want = (sec) => (ONLY.length ? ONLY.includes(sec) || ONLY.includes(sec[0]) : FULL || ESSENTIAL.includes(sec));
const few = (all, some) => (WHOLE ? all : some);
const say = WHOLE || VERBOSE ? (x) => process.stdout.write(x + '\n') : () => {};
const ALLOC_CHILD = process.argv.includes('--alloc-probe');
const RING = 4;                                     // kicks the brain remembers
const fails = [];
const fail = (where, what) => { fails.push(`${where}: ${what}`); };
let audited = 0;                                    // runs that went through finish()
const lockLog = [];                                 // { group, lock, ok } for the summary

// ── output contract ──
const UNIT = ['on', 'idle', 'bass', 'mids', 'highs', 'bassN', 'midsN', 'highsN', 'energy', 'level',
  'kickEnv', 'snareEnv', 'hatEnv', 'kickAmp', 'beatConf', 'barPhase', 'phrasePhase', 'build', 'dropEnv', 'calm'];
const COUNTS = ['kickCount', 'snareCount', 'hatCount', 'beatCount', 'bar', 'phrase', 'dropCount'];
const BOOLS = ['kick', 'snare', 'hat', 'beat', 'drop'];
const BPM_LO = DEFAULTS.bpmMin * 0.9, BPM_HI = DEFAULTS.bpmMax * 1.1 + 1e-6;
const FIELDS = new Set([...UNIT, ...COUNTS, ...BOOLS, 'dt', 'beatPhase', 'bpm', 'period', 'beatInBar', 'spec', 'specN', 'kicks', 'kickAmps']);

function rangeError(o) {
  for (const k of UNIT) { const v = o[k]; if (!(v >= 0 && v <= 1)) return `${k}=${v}`; }
  for (const k of COUNTS) { const v = o[k]; if (!(v >= 0 && Number.isInteger(v))) return `${k}=${v}`; }
  for (const k of BOOLS) if (typeof o[k] !== 'boolean') return `${k} is ${typeof o[k]}`;
  if (!(o.dt >= 0 && o.dt <= 1.5)) return `dt=${o.dt}`;
  if (!(o.beatPhase >= 0 && o.beatPhase < 1)) return `beatPhase=${o.beatPhase}`;
  if (!(o.bpm >= BPM_LO && o.bpm <= BPM_HI)) return `bpm=${o.bpm}`;
  if (!(o.period >= 60 / BPM_HI && o.period <= 60 / BPM_LO)) return `period=${o.period}`;
  if (!(o.beatInBar >= 0 && o.beatInBar <= 3 && Number.isInteger(o.beatInBar))) return `beatInBar=${o.beatInBar}`;
  if (Math.abs(o.on + o.idle - 1) > 1e-9) return `on + idle = ${o.on + o.idle}`;
  for (let i = 0; i < NSPEC; i++) {
    if (!(o.spec[i] >= 0 && o.spec[i] <= 1)) return `spec[${i}]=${o.spec[i]}`;
    if (!(o.specN[i] >= 0 && o.specN[i] <= 1)) return `specN[${i}]=${o.specN[i]}`;
  }
  for (let i = 0; i < RING; i++) {
    if (!(o.kicks[i] >= 0 && o.kicks[i] <= 30)) return `kicks[${i}]=${o.kicks[i]}`;
    if (!(o.kickAmps[i] >= 0 && o.kickAmps[i] <= 1)) return `kickAmps[${i}]=${o.kickAmps[i]}`;
    if (i && o.kicks[i] < o.kicks[i - 1]) return `kicks not ordered: ${Array.from(o.kicks)}`;
  }
  for (const k in o) if (!FIELDS.has(k)) return `undocumented field ${k}`;
  return null;
}

// ── one run, audited step by step ──
const SUMS = ['on', 'bass', 'mids', 'highs', 'bassN', 'midsN', 'highsN', 'energy', 'level', 'kickEnv', 'snareEnv', 'hatEnv', 'build', 'calm', 'dropEnv', 'beatConf'];
function makeAudit(name) {
  const a = {
    name, n: 0, bad: new Map(), T: [], bpm: [], conf: [], ph: [], cnt: [],
    kicks: [], vkicks: [], snares: [], hats: [], drops: [], vdrops: [],
    sum: {}, max: {}, min: {}, prev: null, hMax: 0, tw: 0,
  };
  for (const k of SUMS) { a.sum[k] = 0; a.max[k] = -Infinity; a.min[k] = Infinity; }
  a.sum.spec = 0; a.sum.specN = 0;
  const bad = (what, t) => { if (!a.bad.has(what)) a.bad.set(what, t); };
  a.step = (o, t) => {
    const re = rangeError(o);
    if (re) bad(`range ${re}`, t);
    const pos = o.beatCount + o.beatPhase, bp = (o.bar + o.barPhase) * 4, pp = (o.phrase + o.phrasePhase) * 16;
    const p = a.prev;
    if (p) {
      const h = t - p.t;
      if (h > a.hMax) a.hMax = h;
      // the grid: never back, never a jump, never a stall (its speed stays within 0.4 … 2 × nominal)
      const pmin = Math.min(p.period, o.period), pmax = Math.max(p.period, o.period);
      const d = pos - p.pos, hi = 2.02 * h / pmin + 1e-6;
      if (d < -1e-9) bad(`beatPhase stepped back by ${(-d).toFixed(4)}`, t);
      if (d > hi) bad(`beatPhase jumped ${d.toFixed(4)} beats in ${(h * 1000).toFixed(1)} ms`, t);
      if (d < 0.39 * h / pmax - 1e-6) bad(`beatPhase stalled (${d.toFixed(5)} beats in ${(h * 1000).toFixed(1)} ms)`, t);
      if (o.beat !== (o.beatCount !== p.cnt)) bad('beat flag disagrees with beatCount', t);
      const db = bp - p.bp, dp = pp - p.pp;
      if (db < -1e-6 || db > 1.76 * hi) bad(`barPhase not continuous (${db.toFixed(4)} beats)`, t);
      if (dp < -1e-6 || dp > 1.76 * hi) bad(`phrasePhase not continuous (${dp.toFixed(4)} beats)`, t);
      for (const k of COUNTS) if (o[k] < p.counts[k]) bad(`${k} went down`, t);
      if (o.kick !== (o.kickCount !== p.counts.kickCount)) bad('kick flag disagrees with kickCount', t);
      if (o.snare !== (o.snareCount !== p.counts.snareCount)) bad('snare flag disagrees with snareCount', t);
      if (o.hat !== (o.hatCount !== p.counts.hatCount)) bad('hat flag disagrees with hatCount', t);
      if (o.drop !== (o.dropCount !== p.counts.dropCount)) bad('drop flag disagrees with dropCount', t);
      if (o.kick && !(o.kicks[0] <= h + 1e-6)) bad(`kick ring not fed (${o.kicks[0]})`, t);
      // envelopes only ever fall, except on the step of their event
      if (!o.kick && o.kickEnv > p.kickEnv + 1e-9) bad('kickEnv rose without a kick', t);
      if (!o.snare && o.snareEnv > p.snareEnv + 1e-9) bad('snareEnv rose without a snare', t);
      if (!o.hat && o.hatEnv > p.hatEnv + 1e-9) bad('hatEnv rose without a hat', t);
      if (!o.drop && o.dropEnv > p.dropEnv + 1e-9) bad('dropEnv rose without a drop', t);
      // smooth things are smooth: no step larger than their fastest time constant allows
      for (const k of ['on', 'level', 'calm', 'build']) {
        const dv = Math.abs(o[k] - p[k]);
        const lim = k === 'on' ? 1.02 * (1 - Math.exp(-h / 0.12))
          : k === 'level' ? 1.02 * Math.max(h / Math.max(t - a.T[0], h), 1 - Math.exp(-h / DEFAULTS.levelT))
            : 1.02 * (1 - Math.exp(-h / 0.35));
        if (dv > lim + 1e-6) bad(`${k} stepped by ${dv.toFixed(3)} in ${(h * 1000).toFixed(0)} ms`, t);
      }
      for (const k of SUMS) { a.sum[k] += o[k] * h; if (o[k] > a.max[k]) a.max[k] = o[k]; if (o[k] < a.min[k]) a.min[k] = o[k]; }
      let s = 0, sn = 0;
      for (let i = 0; i < NSPEC; i++) { s += o.spec[i]; sn += o.specN[i]; }
      a.sum.spec += s / NSPEC * h; a.sum.specN += sn / NSPEC * h; a.tw += h;
    }
    if (o.kick) (o.kickAmp >= 0.5 || o.idle < 0.3 ? a.kicks : a.vkicks).push(t);
    if (o.snare) a.snares.push(t);
    if (o.hat) a.hats.push(t);
    if (o.drop) (o.dropEnv > 0.9 ? a.drops : a.vdrops).push(t);
    a.T.push(t); a.bpm.push(o.bpm); a.conf.push(o.beatConf); a.ph.push(o.beatPhase); a.cnt.push(o.beatCount);
    a.prev = { t, pos, bp, pp, period: o.period, cnt: o.beatCount, kickEnv: o.kickEnv, snareEnv: o.snareEnv, hatEnv: o.hatEnv, dropEnv: o.dropEnv,
      on: o.on, level: o.level, calm: o.calm, build: o.build, counts: Object.fromEntries(COUNTS.map((k) => [k, o[k]])) };
    a.n++;
  };
  a.mean = (k) => (a.tw > 0 ? a.sum[k] / a.tw : 0);
  return a;
}

// events the brain raised vs events that happened: the same number, each within `tol` seconds after its hit
function matchEvents(where, what, got, want, tol) {
  if (got.length !== want.length) {
    fail(where, `${what}: ${got.length} edges for ${want.length} hits` + (VERBOSE ? ` got ${got.slice(0, 12).map((x) => x.toFixed(3))} want ${want.slice(0, 12).map((x) => x.toFixed(3))}` : ''));
    return false;
  }
  for (let i = 0; i < want.length; i++) {
    const d = got[i] - want[i];
    if (d < -1e-6 || d > tol) { fail(where, `${what} #${i} edge at ${got[i].toFixed(3)} for hit at ${want[i].toFixed(3)}`); return false; }
  }
  return true;
}

// tempo and phase against the truth. bpmOf(t) = true bpm, posOf(t) = true beat position; mult = the
// octave the brain is allowed to read it in; mod = 1 (beat on the beat) or 0.5 (on the beat or the "and")
function tempoStats(a, { bpmOf, posOf, from = 0, to = Infinity, firstKick = 0, mult = 1, mod = 1, tolBpm = 0.02 }) {
  let lockT = NaN, okFrom = NaN, bmin = Infinity, bmax = -Infinity;
  let es = 0, en = 0, emax = 0;
  for (let i = 0; i < a.T.length; i++) {
    const t = a.T[i];
    if (t < from || t > to) continue;
    if (Number.isNaN(lockT) && a.conf[i] >= 0.5) lockT = t;
    const exp = bpmOf(t) * mult, err = Math.abs(a.bpm[i] - exp) / exp;
    if (err <= tolBpm) { if (Number.isNaN(okFrom)) okFrom = t; } else okFrom = NaN;
  }
  const settled = Number.isNaN(okFrom) ? Infinity : okFrom;
  for (let i = 0; i < a.T.length; i++) {
    const t = a.T[i];
    if (t < settled + 2 || t > to) continue;
    if (a.bpm[i] < bmin) bmin = a.bpm[i];
    if (a.bpm[i] > bmax) bmax = a.bpm[i];
    let e = (a.ph[i] - posOf(t) * mult) / mod;
    e = (e - Math.round(e)) * mod;
    const ms = e * 60000 / (bpmOf(t) * mult);
    es += ms; en++;
    if (Math.abs(ms) > Math.abs(emax)) emax = ms;
  }
  const t1 = Math.max(from, firstKick), P = 60 / bpmOf(t1);           // counted in true beats
  return { lockBeats: (lockT - t1) / P, okBeats: (settled - t1) / P, settled, bmin, bmax, errMean: en ? es / en : NaN, errMax: emax, n: en, mult };
}

// ── table ──
const rows = [];
const COLS = [['case', 50], ['fps', 6], ['kick', 8], ['snare', 7], ['hat', 8], ['bpm', 14], ['lock', 5], ['2%', 5], ['phase ms', 12], ['drops', 6], ['bld', 5], ['calm', 5], ['on', 5], ['', 4]];
function printTable(title) {
  if (!rows.length) return;                         // a section that was not run
  say(`\n${title}`);
  say(COLS.map(([n, w]) => n.padEnd(w)).join(' '));
  say(COLS.map(([, w]) => '-'.repeat(w)).join(' '));
  for (const r of rows) say(COLS.map(([, w], i) => String(r[i] == null ? '' : r[i]).padEnd(w)).join(' ').trimEnd());
  rows.length = 0;
}
const f1 = (x) => (Number.isFinite(x) ? x.toFixed(1) : '—');
const f2 = (x) => (Number.isFinite(x) ? x.toFixed(2) : '—');
const cmp = (g, w) => `${g}/${w}`;

function finish(a, where, { truth, expect = {}, rate, group }) {
  audited++;
  const failsBefore = fails.length;
  for (const [what, t] of a.bad) fail(where, `${what} (first at t=${t.toFixed(3)})`);
  // a hit that happened before the brain's first step cannot be an edge (its pulse is already in flight)
  const t0 = a.T[0] - 1e-9, seen = (arr) => arr && arr.filter((x) => x >= t0);
  const tk = seen(truth.kick), tsn = seen(truth.snare), th = seen(truth.hat);
  const tol = a.hMax + 0.02;
  if (tk) matchEvents(where, 'kick', a.kicks, tk, tol);
  if (tsn) matchEvents(where, 'snare', a.snares, tsn, tol);
  if (th) matchEvents(where, 'hat', a.hats, th, tol);
  let ts = null;
  if (expect.bpmOf) {
    const base = { bpmOf: expect.bpmOf, posOf: expect.posOf, from: expect.from || 0, to: expect.to, firstKick: tk && tk.length ? tk[0] : 0, mod: expect.phaseMod || 1 };
    for (const mult of expect.alts || [1]) {
      const c = tempoStats(a, Object.assign({ mult }, base));
      if (!ts || c.okBeats < ts.okBeats) ts = c;
    }
    if (!expect.info) {
      const lim = expect.okBeats == null ? 12 : expect.okBeats;
      if (!(ts.okBeats <= lim)) fail(where, `bpm not within 2% after ${lim} beats (took ${f1(ts.okBeats)}; ${f1(a.bpm[a.bpm.length - 1])} at the end)`);
      if (expect.lockBeats != null && !(ts.lockBeats <= expect.lockBeats)) fail(where, `not locked after ${expect.lockBeats} beats (took ${f1(ts.lockBeats)})`);
      if (expect.phaseMs != null && !(Math.abs(ts.errMax) <= expect.phaseMs)) fail(where, `beat phase off by up to ${f1(ts.errMax)} ms (limit ${expect.phaseMs})`);
      if (group) lockLog.push({ group, lock: ts.lockBeats, ok: ts.okBeats });
    }
  }
  if (expect.drops) {
    const want = expect.drops, tolD = expect.dropTol || 0.30;
    if (a.drops.length !== want.length) fail(where, `${a.drops.length} drops, expected ${want.length}` + (VERBOSE ? ` at ${a.drops.map((x) => x.toFixed(2))} vs ${want.map((x) => x.toFixed(2))}` : ''));
    else for (let i = 0; i < want.length; i++) if (a.drops[i] < want[i] - 1e-6 || a.drops[i] > want[i] + tolD) fail(where, `drop #${i} at ${a.drops[i].toFixed(3)}, expected ${want[i].toFixed(3)} (+${tolD})`);
  }
  if (expect.check) expect.check(a, where, ts);
  const bpmCell = ts ? (Number.isFinite(ts.bmin) ? `${f1(ts.bmin)}..${f1(ts.bmax)}` : `(${f1(a.bpm[a.bpm.length - 1])})`) : f1(a.bpm[a.bpm.length - 1]);
  rows.push([where.replace(/ @.*/, ''), rate, tk ? cmp(a.kicks.length, tk.length) : a.kicks.length + (a.vkicks.length ? `+${a.vkicks.length}v` : ''),
    tsn ? cmp(a.snares.length, tsn.length) : a.snares.length, th ? cmp(a.hats.length, th.length) : a.hats.length,
    bpmCell, ts ? f1(ts.lockBeats) : '', ts ? f1(ts.okBeats) : '', ts ? `${f1(ts.errMean)}/${f1(ts.errMax)}` : '',
    a.drops.length + (a.vdrops.length ? `+${a.vdrops.length}v` : ''), f2(a.max.build), f2(a.mean('calm')), f2(a.mean('on')),
    fails.length === failsBefore ? (expect.info ? 'info' : 'ok') : 'FAIL']);
  return ts;
}

// ── runners ──
const FRAME_RATES = [15, 30, 60, 144];
const APP_RATES = [['144', { display: 144 }], ['60', { display: 60 }], ['cap30', { display: 60, cap: 30 }], ['cap15', { display: 60, cap: 15 }]];
// the essentials are run at two rates of each kind, so that "the same at any frame rate" is still looked at
const RATES = few(FRAME_RATES, [30, 60]), AT60 = RATES.indexOf(60);
const ARATES = few(APP_RATES, [APP_RATES[1], APP_RATES[2]]), APP60 = ARATES.indexOf(APP_RATES[1]);
// Beats until the tempo may be asked to be within 2% for good. A kick is only known to the frame it showed
// up in (uniform over 1/fps, σ = 1/(fps·√12)); the slope of a straight line through N + 1 such times is off by
// σ·√12 / N^1.5 = 1 / (fps·N^1.5), and 2.5 of those have to fit inside 2% of the period P:
// N ≥ (125 / (fps·P))^(2/3). Two beats of grace on top; never less than `base`.
const okLimit = (fps, bpm, base = 6) => Math.max(base, Math.ceil(Math.pow(125 * bpm / (60 * fps), 2 / 3)) + 2);

function frameRun(name, prof, bpm, fps, dur, { sourceOpts, expect, hitch, brainOpts, onStep, group } = {}) {
  const source = makeFrameSource(prof, bpm, sourceOpts);
  const brain = makeBrain(brainOpts);
  const a = makeAudit(name);
  runFrames(source, { dt: 1 / fps, dur, hitch }, (f, d, t) => { const o = brain.step(f, d, t); a.step(o, t); if (onStep) onStep(o, t, f); });
  const where = `${name} @${fps}`;
  const ts = finish(a, where, { truth: source.truth, expect: expect ? expect(source) : {}, rate: String(fps), group });
  return { a, ts, brain, source };
}

function appRun(name, score, rateName, cfg, { preset = 'default', expect, brainOpts, onStep, musicOpts, group } = {}) {
  const music = score ? makeMusic(score, musicOpts) : null;
  const eng = makeEngine(preset);
  const brain = makeBrain(brainOpts);
  const a = makeAudit(name);
  runApp(eng, Object.assign({ dur: score ? score.dur : 30, music }, cfg), (f, d, t) => { const o = brain.step(f, d, t); a.step(o, t); if (onStep) onStep(o, t, f); });
  const where = `${name} @${rateName}`;
  const ts = finish(a, where, { truth: eng.fires, expect: expect ? expect(score, eng) : {}, rate: rateName, group });
  return { a, ts, brain, eng };
}

const spread = (xs) => Math.max(...xs) - Math.min(...xs);
// the same music at every frame rate must give the same picture: time-averages of the smooth outputs agree
// (absolute bands within 0.06; the self-normalised ones stretch a range of ~0.2 to 0..1, so within 0.12)
const spreadLog = { abs: 0, norm: 0 };
function sameAcrossRates(where, runs, keys) {
  for (const k of keys) {
    const v = runs.map((r) => r.a.mean(k)), isN = /N$/.test(k), tol = isN ? 0.12 : 0.06, sp = spread(v);
    if (isN) spreadLog.norm = Math.max(spreadLog.norm, sp); else spreadLog.abs = Math.max(spreadLog.abs, sp);
    if (sp > tol) fail(where, `mean ${k} differs across frame rates: ${v.map((x) => x.toFixed(3)).join(' / ')}`);
  }
}
const SMOOTH = ['bass', 'mids', 'highs', 'energy', 'level', 'kickEnv', 'bassN', 'midsN', 'highsN', 'build', 'calm', 'dropEnv'];

// ── A · audio made once per rendered frame ──
const steadyRef = {};
if (!ALLOC_CHILD && want('A')) {
for (const bpm of few([96, 126, 140, 174], [126])) {
  const runs = [];
  for (const fps of RATES) {
    runs.push(frameRun(`per-frame steady ${bpm}`, 'steady', bpm, fps, 40, {
      group: `per-frame, every kick, ${fps} fps`,
      expect: () => ({
        bpmOf: () => bpm, posOf: (t) => t * bpm / 60, okBeats: okLimit(fps, bpm), lockBeats: 2.2, phaseMs: 1000 / fps * 0.75 + 12, drops: [],
        check(a, where) {
          if (a.mean('on') < 0.999) fail(where, `on averaged ${a.mean('on')}`);
          if (a.max.build > 0.05) fail(where, `build reached ${a.max.build.toFixed(2)} in a steady groove`);
          if (a.mean('calm') > 0.05) fail(where, `calm averaged ${a.mean('calm').toFixed(2)} in a steady groove`);
          if (a.conf[a.conf.length - 1] < 0.9) fail(where, 'beatConf low at the end');
          if (a.vkicks.length) fail(where, `${a.vkicks.length} virtual kicks while music plays`);
        },
      }),
    }));
  }
  sameAcrossRates(`per-frame steady ${bpm}`, runs, SMOOTH);
  if (bpm === 126) steadyRef.frame = runs[AT60].a;
}
for (const bpm of few([126, 140, 174], [126])) {
  for (const fps of few(FRAME_RATES, [60])) {
    frameRun(`per-frame steady ${bpm}, every 2nd kick only`, 'steady', bpm, fps, 40, {
      sourceOpts: { half: true }, group: bpm === 174 ? 'per-frame, every 2nd kick, 174 bpm (87 and 174 both in range)' : 'per-frame, every 2nd kick, 126 / 140 bpm',
      // 174 first reads as 87 (in range) until the bass band has shown a bump on every half beat
      expect: () => ({ bpmOf: () => bpm, posOf: (t) => t * bpm / 60, okBeats: bpm === 174 ? 24 : okLimit(fps, bpm, 8), lockBeats: 4.2, phaseMs: 1000 / fps * 0.75 + 12, drops: [] }),
    });
  }
}
// the opposite fault: a detector that fires twice per beat (the same source at 2 × bpm is exactly that). The fires are
// 192 … 280 a minute, out of range, so the tempo has to come out as bpm; at 87 both 87 and 174 are in range.
// Every kick is a beat or an "and", and the kicks cannot say which is which: the snares do, so the grid may slide
// half a beat, once, when enough of them have been heard (that slide is the worst figure in the phase column).
for (const bpm of few([87, 96, 126, 140], [])) {
  for (const fps of FRAME_RATES) {
    frameRun(`per-frame steady ${bpm}, a kick on every half beat`, 'steady', bpm * 2, fps, 40, {
      group: 'per-frame, a kick on every half beat (twice per beat)',
      expect: () => ({ bpmOf: () => bpm, posOf: (t) => t * bpm / 60, okBeats: okLimit(fps, bpm * 2, 8), lockBeats: 2.2, phaseMs: 15000 / bpm + 5, drops: [],
        alts: bpm === 87 ? [1, 2] : [1], phaseMod: 0.5,
        check(a, where) {
          const mult = a.bpm[a.bpm.length - 1] > bpm * 1.5 ? 2 : 1, tEnd = a.T[a.T.length - 1];
          let ref = null, moves = 0, worst = 0;
          for (let i = 0; i < a.T.length; i++) {
            if (a.conf[i] < 0.5) continue;
            const t = a.T[i], off = a.cnt[i] + a.ph[i] - t * bpm * mult / 60;
            if (ref === null) ref = off;
            if (Math.abs(off - ref) > 0.3) { moves++; ref = off; }
            if (t > tEnd - 15) { let e = off * 2; e = (e - Math.round(e)) / 2; const ms = Math.abs(e) * 60000 / (bpm * mult); if (ms > worst) worst = ms; }
          }
          if (moves > 2) fail(where, `the grid moved half a beat ${moves} times`);
          if (worst > 1000 / fps * 0.75 + 12) fail(where, `beat phase off by ${worst.toFixed(1)} ms in the last 15 s`);
          if (a.max.build > 0.05) fail(where, `build reached ${a.max.build.toFixed(2)} in a steady groove`);
        },
      }),
    });
  }
}
printTable('A1 · audio made once per frame, steady four-on-the-floor');

// song: 8 bars groove, 4 bars breakdown (no kick, rising highs), 4 bars drop — three times round
for (const bpm of few([126, 140], [126])) {
  const runs = [];
  for (const fps of RATES) {
    const P = 60 / bpm, loop = 64 * P;
    const drops = [0, 1, 2].map((k) => 48 * P + k * loop);
    let driftMax = 0, grooveBuild = 0;
    const r = frameRun(`per-frame song ${bpm}`, 'song', bpm, fps, 3 * loop - 0.01, {
      onStep(o, t) {
        const b = (t / P) % 64;
        if (b >= 33 && b < 48.5) { let e = o.beatPhase - t / P; e -= Math.round(e); if (Math.abs(e) > driftMax) driftMax = Math.abs(e); }
        if (t > 8 && (b < 31 || b > 53) && o.build > grooveBuild) grooveBuild = o.build;
      },
      expect: () => ({
        bpmOf: () => bpm, posOf: (t) => t / P, okBeats: okLimit(fps, bpm), phaseMs: 1000 / fps * 0.75 + 25, drops, dropTol: 1 / fps + 0.03,
        check(a, where) {
          if (driftMax > 0.12) fail(where, `grid drifted ${driftMax.toFixed(3)} beats through the breakdown`);
          if (grooveBuild > 0.08) fail(where, `build ${grooveBuild.toFixed(2)} outside the breakdown`);
          if (a.max.build < 0.6) fail(where, `build only reached ${a.max.build.toFixed(2)} in the breakdown`);
          if (a.max.dropEnv < 0.99) fail(where, 'dropEnv did not reach 1');
        },
      }),
    });
    runs.push(r);
    rows[rows.length - 1][0] += ` (drift ${driftMax.toFixed(3)})`;
  }
  sameAcrossRates(`per-frame song ${bpm}`, runs, SMOOTH);
}
printTable('A2 · audio made once per frame, song ×3: 8 bars groove → 4 bars breakdown → 4 bars drop (exactly 3 drops; "drift" = worst grid error in beats while the kick is away)');

{
  for (const fps of few(FRAME_RATES, [30])) {
    frameRun('per-frame pad (no kicks)', 'pad', 126, fps, 60, {
      expect: () => ({ drops: [], check(a, where) {
        if (a.kicks.length || a.vkicks.length) fail(where, 'kicks in a pad');
        if (a.mean('on') < 0.999) fail(where, 'pad is not "on"');
        if (a.mean('calm') < 0.5) fail(where, `calm averaged ${a.mean('calm').toFixed(2)}`);
        if (a.max.build > 0.05) fail(where, `build ${a.max.build.toFixed(2)} in a pad`);
        if (a.conf[a.conf.length - 1] > 0.05) fail(where, 'beatConf without a beat');
      } }),
    });
  }
  // silence (spectrum null) and a connected but silent source (spectrum all zeros)
  for (const kind of ['null', 'zeros']) {
    const runs = [], rates = kind === 'null' ? RATES : few(FRAME_RATES, [60]);
    for (const fps of rates) {
      const brain = makeBrain(), a = makeAudit(`silence ${kind}`), f = emptyFrame();
      if (kind === 'zeros') { f.spectrum = new Uint8Array(512); f.waveform = new Uint8Array(1024).fill(128); }
      const dt = 1 / fps, snap = [];
      for (let i = 1; i <= 120 * fps; i++) {
        const t = i / fps;
        const o = brain.step(f, dt, t);
        a.step(o, t);
        // every 5 s, a third of a second off the beat boundaries so a virtual kick never lands exactly on a sample
        if ((i - fps / 3) % (5 * fps) === 0) snap.push([o.bass, o.mids, o.highs, o.energy, o.beatCount + o.beatPhase, o.kickEnv, o.spec[3], o.spec[20], o.calm, o.build, o.barPhase]);
      }
      finish(a, `silence (spectrum ${kind}) @${fps}`, { truth: {}, rate: String(fps), expect: { check(a2, w) {
        if (a2.max.on > 0) fail(w, 'on > 0 in silence');
        if (a2.kicks.length) fail(w, 'real kicks in silence');
        const want = Math.floor(120 * DEFAULTS.idleBpm / 60);
        if (Math.abs(a2.vkicks.length - want) > 1) fail(w, `${a2.vkicks.length} virtual kicks, expected ~${want}`);
        if (a2.drops.length) fail(w, 'a full-strength drop in silence');
        if (a2.vdrops.length !== 1) fail(w, `${a2.vdrops.length} idle drops in 120 s, expected 1`);
        if (a2.max.kickEnv > DEFAULTS.idleKick + 1e-6) fail(w, `idle kickEnv up to ${a2.max.kickEnv.toFixed(2)}`);
        if (a2.max.dropEnv > 0.5 + 1e-6) fail(w, `idle dropEnv up to ${a2.max.dropEnv.toFixed(2)}`);
        if (a2.mean('calm') < 0.9) fail(w, `calm averaged ${a2.mean('calm').toFixed(2)}`);
        if (a2.min.bass <= 0.02 || a2.max.bass - a2.min.bass < 0.05) fail(w, 'idle bass does not breathe');
      } } });
      runs.push({ a, snap });
    }
    // the idle clock is a function of time alone: every frame rate must give the same picture
    let worst = 0;
    for (let s = 0; s < runs[0].snap.length; s++) for (let r = 1; r < runs.length; r++) for (let k = 0; k < runs[0].snap[s].length; k++) {
      const d = Math.abs(runs[r].snap[s][k] - runs[0].snap[s][k]);
      if (d > worst) worst = d;
    }
    if (runs[0].snap.length < 20) fail(`silence (spectrum ${kind})`, 'samples missing');
    if (worst > 5e-3) fail(`silence (spectrum ${kind})`, `idle outputs differ by up to ${worst.toFixed(4)} between frame rates at the same instant`);
    rows[rows.length - 1][0] += ` (rates agree to ${worst.toExponential(1)})`;
    // clearly lower energy than real music
    const q = runs[rates.indexOf(60)].a, m = steadyRef.frame;
    for (const k of ['bass', 'energy', 'kickEnv']) if (!(q.mean(k) < 0.6 * m.mean(k))) fail(`silence (spectrum ${kind})`, `idle ${k} ${q.mean(k).toFixed(3)} is not clearly below music ${m.mean(k).toFixed(3)}`);
    if (!(q.sum.spec / q.tw < 0.6 * m.sum.spec / m.tw)) fail(`silence (spectrum ${kind})`, 'idle spectrum is not clearly below music');
    if (kind === 'null') steadyRef.idle = q;
  }
}
printTable('A3 · audio made once per frame: pad, audio off (spectrum null), connected but silent (spectrum all zeros); "+Nv" = idle (virtual) kicks / drops');
{
  const q = steadyRef.idle, m = steadyRef.frame;
  say(`    idle vs music (time-averages at 60 fps): bass ${q.mean('bass').toFixed(3)} vs ${m.mean('bass').toFixed(3)}, energy ${q.mean('energy').toFixed(3)} vs ${m.mean('energy').toFixed(3)}, `
    + `kickEnv ${q.mean('kickEnv').toFixed(3)} vs ${m.mean('kickEnv').toFixed(3)} (peak ${q.max.kickEnv.toFixed(2)} vs ${m.max.kickEnv.toFixed(2)}), spectrum ${(q.sum.spec / q.tw).toFixed(3)} vs ${(m.sum.spec / m.tw).toFixed(3)}`);
}

for (const fps of few([30, 60, 144], [60])) {
  for (const hd of few([0.1, 0.25], [0.25])) {
    frameRun(`per-frame steady 126, one ${hd * 1000} ms step`, 'steady', 126, fps, 30, {
      hitch: { at: 12.03, dt: hd },
      expect: () => ({ bpmOf: () => 126, posOf: (t) => t * 2.1, okBeats: okLimit(fps, 126), phaseMs: hd * 500 + 20, drops: [],
        check(a, where) { let lo = 1; for (let i = 0; i < a.T.length; i++) if (a.T[i] > 6 && a.conf[i] < lo) lo = a.conf[i]; if (lo < 0.5) fail(where, `lost lock (beatConf ${lo.toFixed(2)})`); } }),
    });
  }
}
// frame times that wander: every frame a different step between 7 and 45 ms (mean ≈ 16 ms)
for (const seed of few([1, 2, 3], [])) {
  const P = 60 / 126, loop = 64 * P, dur = 3 * loop - 0.01;
  const source = makeFrameSource('song', 126), brain = makeBrain(), a = makeAudit('jitter'), f = emptyFrame();
  let t = 0, z = seed * 7919, driftMax = 0;
  const rnd = () => { z = (Math.imul(z, 1103515245) + 12345) & 0x7fffffff; return z / 0x80000000; };
  while (t < dur) {
    const d = 0.007 + 0.038 * rnd() * rnd();
    t += d;
    source.synth(f, t, d);
    const o = brain.step(f, d, t);
    a.step(o, t);
    const b = (t / P) % 64;
    if (b >= 33 && b < 48.5) { let e = o.beatPhase - t / P; e -= Math.round(e); if (Math.abs(e) > driftMax) driftMax = Math.abs(e); }
  }
  finish(a, `per-frame song 126, every step 7…45 ms (seed ${seed}) @~60`, { truth: source.truth, rate: '~60', expect: {
    bpmOf: () => 126, posOf: (tt) => tt / P, okBeats: 8, phaseMs: 45, drops: [0, 1, 2].map((k) => 48 * P + k * loop), dropTol: 0.045 + 0.03,
    check(a2, where) { if (driftMax > 0.12) fail(where, `grid drifted ${driftMax.toFixed(3)} beats through the breakdown`); },
  } });
  rows[rows.length - 1][0] += ` (drift ${driftMax.toFixed(3)})`;
}
printTable('A4 · audio made once per frame: one long step (hitch) in a steady groove; and the song with every frame a different length');
}

// ── B · the app's cadence ──
const groove = (bpm, beats, extra = {}) => Object.assign({ beats, bpm, kick: FOUR, snare: BACKBEAT, hat: OFFBEATS }, extra);
if (!ALLOC_CHILD && want('B1')) {
for (const preset of ['edm', 'default']) {
  for (const bpm of few([96, 126, 140, 174], [126])) {
    const runs = [];
    for (const [rn, cfg] of ARATES) {
      const score = buildScore([groove(bpm, Math.round(45 * bpm / 60 / 4) * 4)]);
      // default preset: 500 ms cooldown → 126 fires late / slips, 140 and 174 fire on every other kick
      const slow = preset === 'default' && bpm > 120;
      runs.push(appRun(`app ${preset} ${bpm}`, score, rn, cfg, { preset,
        group: !slow ? 'app, every kick detected' : bpm === 174 ? 'app, default preset, 174 bpm (every 2nd kick; 87 ↔ 174)' : bpm === 126 ? 'app, default preset, 126 bpm (late kicks and slips)' : 'app, default preset, 140 bpm (every 2nd kick)',
        expect: (sc) => ({
          bpmOf: () => bpm, posOf: (t) => sc.beatAt(t), okBeats: slow ? (bpm === 174 ? 24 : 14) : 8, phaseMs: slow ? 60 : 45, drops: [],
          check(a, where) {
            if (a.max.build > 0.1) fail(where, `build reached ${a.max.build.toFixed(2)} in a steady groove`);
            if (a.conf[a.conf.length - 1] < 0.8) fail(where, `beatConf ${a.conf[a.conf.length - 1].toFixed(2)} at the end`);
          },
        }) }));
    }
    sameAcrossRates(`app ${preset} ${bpm}`, runs, SMOOTH.concat(['snareEnv', 'hatEnv']));
    if (preset === 'edm' && bpm === 126) steadyRef.app = runs[APP60].a;
  }
}
printTable('B1 · app cadence, steady four-on-the-floor; preset edm (240 ms kick cooldown) and default (500 ms: above 120 bpm kicks fire late, slip, or every other one)');
}

function songScore(bpm, loops = 3) {
  return buildScore([
    groove(bpm, 32),
    { beats: 16, bpm, kick: null, snare: null, hat: OFFBEATS, level: { bass: 0.17, mids: 0.24, highs: 0.10 }, rise: 1 },
    groove(bpm, 16, { level: { bass: 0.36, mids: 0.34, highs: 0.17 }, gain: 1.1 }),
  ], { loops });
}
if (!ALLOC_CHILD && want('B2')) {
for (const preset of few(['edm', 'default'], ['edm'])) {
  for (const bpm of few([126, 140], [126])) {
    const runs = [];
    for (const [rn, cfg] of ARATES) {
      const score = songScore(bpm);
      const P = 60 / bpm;
      const drops = score.segs.filter((s, i) => i % 3 === 2).map((s) => s.t0);
      let driftMax = 0, grooveBuild = 0;
      const r = appRun(`app song ${preset} ${bpm}`, score, rn, cfg, { preset,
        onStep(o, t) {
          const b = (t / P) % 64;
          if (b >= 33 && b < 48.5) { let e = o.beatPhase - t / P; e -= Math.round(e); if (Math.abs(e) > driftMax) driftMax = Math.abs(e); }
          if (t > 8 && (b < 31 || b > 53) && o.build > grooveBuild) grooveBuild = o.build;
        },
        expect: () => ({
          bpmOf: () => bpm, posOf: (t) => t / P, okBeats: preset === 'default' ? 14 : 8, phaseMs: 70, drops, dropTol: 0.12,
          check(a, where) {
            if (driftMax > 0.15) fail(where, `grid drifted ${driftMax.toFixed(3)} beats through the breakdown`);
            if (grooveBuild > 0.1) fail(where, `build ${grooveBuild.toFixed(2)} outside the breakdown`);
            if (a.max.build < 0.6) fail(where, `build only reached ${a.max.build.toFixed(2)}`);
          },
        }) });
      rows[rows.length - 1][0] += ` (drift ${driftMax.toFixed(3)})`;
      runs.push(r);
    }
    sameAcrossRates(`app song ${preset} ${bpm}`, runs, SMOOTH);
  }
}
printTable('B2 · app cadence, song ×3: 32 beats groove → 16 beats breakdown (no kick, rising highs) → 16 beats drop');

// …and what is no drop. A bar without the kick with nothing rising under it is a fill, not a build: the kick
// that ends it is no drop. And a drop is one event: the groove it brings back (louder than the breakdown was,
// for seconds) does not make another, however fast the music (at 174 bpm eight beats take 2.8 s).
{
  const [rn, cfg] = APP_RATES[1];
  const fill = buildScore([groove(126, 32), { beats: 4, bpm: 126, kick: null, snare: BACKBEAT, hat: OFFBEATS }, groove(126, 28)]);
  appRun('app a bar without the kick edm 126', fill, rn, cfg, { preset: 'edm', expect: (sc) => ({
    bpmOf: () => 126, posOf: (t) => sc.beatAt(t), okBeats: 8, phaseMs: 45, drops: [],
    check(a, where) { if (a.max.build > 0.2) fail(where, `build reached ${a.max.build.toFixed(2)} in a bar without the kick`); },
  }) });
  if (WHOLE) {
    const fast = songScore(174, 2), P = 60 / 174;
    appRun('app song edm 174', fast, rn, cfg, { preset: 'edm', expect: () => ({
      bpmOf: () => 174, posOf: (t) => t / P, okBeats: 8, phaseMs: 70, drops: fast.segs.filter((sg, i) => i % 3 === 2).map((sg) => sg.t0), dropTol: 0.12,
    }) });
  }
  printTable('B2 · app cadence: a bar without the kick (no drop); with --full, the song at 174 bpm ×2 (one drop each time)');
  // A source that cuts out and comes back: the first kick back is a drop (it comes out of a silence), but not
  // twice within four seconds, however fast the music; four seconds on, it is one again.
  const src = makeFrameSource('steady', 174), f = emptyFrame(), brain = makeBrain(), drops = [];
  for (let i = 1; i <= 60 * 18; i++) {
    const t = i / 60;
    src.synth(f, t, 1 / 60);
    const out = (t >= 6 && t < 6.8) || (t >= 9 && t < 9.8) || (t >= 15 && t < 15.8);
    if (brain.step(out ? null : f, 1 / 60, t).drop) drops.push(t);
  }
  if (drops.length !== 2 || !(drops[0] > 6.79 && drops[0] < 7.2 && drops[1] > 15.79 && drops[1] < 16.2)) {
    fail('a source that cuts out at 6, 9 and 15 s, 174 bpm', `drops at ${drops.map((x) => x.toFixed(2)).join(', ') || 'no time'} s, expected one as it comes back at 6.8 s, none at 9.8 s (3 s after the last) and one at 15.8 s`);
  }
  say(`    a source at 174 bpm that cuts out for 0.8 s at 6, 9 and 15 s: drops at ${drops.map((x) => x.toFixed(2)).join(', ')} s (one drop, then none within 4 s of it, then one again)`);
}
}

// tempo change: 120 → 132 → 100, a jump each time
if (!ALLOC_CHILD && want('B3')) {
for (const preset of ['edm', 'default']) {
  for (const [rn, cfg] of APP_RATES) {
    const score = buildScore([groove(120, 48), groove(132, 64), groove(100, 48)]);
    // default preset, 132 bpm: the 500 ms cooldown lets every other kick through, and at a 144 Hz display
    // (48 Hz reactivity ticks) also fires 45 ms late on the tail of the kick it had to skip. Right after the
    // jump those late kicks fit 175 bpm (four beats where 132 has three) better than anything else — the bass
    // history that would say otherwise is still full of 120 — and the brain holds 175 for about 7 beats
    // before 132 wins: 14.3 beats in all.
    const lim = preset === 'default' ? 20 : 10;
    appRun(`app tempo 120→132→100 ${preset}`, score, rn, cfg, { preset, expect: () => ({ check(a, where) {
      for (const sg of score.segs) {
        const ts = tempoStats(a, { bpmOf: () => sg.sec.bpm, posOf: (t) => score.beatAt(t), from: sg.t0, to: sg.t1 });
        sg.ts = ts;
        if (!(ts.okBeats <= lim)) fail(where, `${sg.sec.bpm} bpm not within 2% after ${lim} beats (took ${f1(ts.okBeats)})`);
        if (!(Math.abs(ts.errMax) <= 70)) fail(where, `${sg.sec.bpm} bpm: beat phase off by up to ${f1(ts.errMax)} ms`);
      }
      if (a.drops.length) fail(where, `${a.drops.length} drops on a tempo change`);
    } }) });
    const last = rows[rows.length - 1];
    last[5] = score.segs.map((s) => f1(s.ts.bmin) + '..' + f1(s.ts.bmax)).join(' ');
    last[7] = score.segs.map((s) => f1(s.ts.okBeats)).join(',');
    last[8] = score.segs.map((s) => f1(s.ts.errMax)).join(',');
  }
}
COLS[5][1] = 40; COLS[7][1] = 14; COLS[8][1] = 18;
printTable('B3 · app cadence, tempo jumps 120 → 132 → 100 bpm (2%: beats until settled after each jump; phase: worst error per section)');
COLS[5][1] = 14; COLS[7][1] = 5; COLS[8][1] = 12;
}

// swung / irregular kicks (edm preset). G = a ghost kick at 0.6 strength.
const G = (off) => [off, 0.6];
const IRREG = [
  // label, bpm, sections, score options, octaves allowed, phase modulo, beats allowed until within 2%, where the grid must end up
  ['humanised ±15 ms, every 5th kick missing', 124, [{ beats: 96, bpm: 124, kick: FOUR, snare: BACKBEAT, hat: OFFBEATS }], { jitter: 0.015, drop: 0.2, seed: 7 }, [1], 1, 16],
  ['swung pick-up: 1 2 3 (3⅔) 4', 124, [{ beats: 96, bpm: 124, kick: [0, 1, 2, G(2.667), 3], snare: BACKBEAT, hat: [0.667, 1.667, 2.667, 3.667] }], {}, [1], 1, 16],
  ['tresillo 3-3-2: 1 (2&) 4', 124, [{ beats: 96, bpm: 124, kick: [0, 1.5, 3], snare: BACKBEAT, hat: OFFBEATS }], {}, [1], 1, 16],
  ['half-time: kick on 1 and 3 only', 124, [{ beats: 96, bpm: 124, kick: [0, 2], snare: [1, 3], hat: OFFBEATS }], {}, [1], 1, 16],
  // two of the three kicks are on the "and": the beat is put where most kicks are, i.e. half a beat over
  ['broken beat: 1 (2&) (3&)  [beat or and]', 124, [{ beats: 96, bpm: 124, kick: [0, 1.5, 2.5], snare: BACKBEAT, hat: OFFBEATS }], {}, [1], 0.5, 16, 'and'],
  // one kick on the beat, one on the "and": the kicks cannot say which is which, the snares (on 2 and 4) do,
  // a few bars in (the grid then slides half a beat, which is the ±86 ms in the phase column). 174 and 87
  // are both in range. Two kicks a bar, 2.5 and 1.5 beats apart, also nearly fit 5 beats to the bar.
  ['two-step 174: 1 (3&)  [beat or and]', 174, [{ beats: 128, bpm: 174, kick: [0, 2.5], snare: BACKBEAT, hat: OFFBEATS }], {}, [1, 0.5], 0.5, 16, 'beat'],
  // a ghost kick 1/3 beat before a main kick: the detector's cooldown (240 ms) then hides that main kick,
  // and what is left is kicks on 2 and 4 with a ghost after each
  ['swung ghosts: 1 2 (2⅔) 3 4 (4⅔), 3 and 1 hidden', 124, [{ beats: 96, bpm: 124, kick: [0, 1, G(1.667), 2, 3, G(3.667)], snare: BACKBEAT, hat: [0.667, 1.667, 2.667, 3.667] }], {}, [1], 1, 16],
];
if (!ALLOC_CHILD && want('B4')) {
for (const [label, bpm, secs, o2, alts, mod, okB, sideWant] of IRREG) {
  const info = false;
  const runs = [];
  for (const [rn, cfg] of APP_RATES) {
    const score = buildScore(secs, o2);
    runs.push(appRun(`app ${label}`, score, rn, cfg, { preset: 'edm', group: info ? null : 'app, irregular kick patterns', expect: (sc) => ({
      bpmOf: () => bpm, posOf: (t) => sc.beatAt(t), okBeats: okB, phaseMs: 90, drops: [], alts, phaseMod: mod, info: !!info,
    }) }));
  }
  // whatever it settles on, it is the same reading at every frame rate
  if (!info) {
    const m = runs.map((r) => r.ts.mult);
    if (new Set(m).size > 1) fail(`app ${label}`, `octave differs across frame rates: ${m.join(' / ')}`);
    if (mod === 1) continue;
    // … and the same choice of beat vs "and"
    const side = runs.map((r) => { let e = r.brain.o.beatPhase - r.ts.mult * buildScore(secs, o2).beatAt(r.a.T[r.a.T.length - 1]); e -= Math.round(e); return Math.abs(e) > 0.25 ? 'and' : 'beat'; });
    rows.slice(-4).forEach((row, i) => { row[0] = row[0].replace('[beat or and]', `[on the ${side[i]}]`); });
    if (new Set(side).size > 1) fail(`app ${label}`, `beat / "and" choice differs across frame rates: ${side.join(' / ')}`);
    else if (sideWant && side[0] !== sideWant) fail(`app ${label}`, `the grid ended on the ${side[0]}, expected the ${sideWant}`);
  }
}
printTable('B4 · app cadence (edm preset), swung and irregular kick patterns');
}

if (!ALLOC_CHILD && want('B5')) {
for (const [rn, cfg] of few(APP_RATES, [APP_RATES[1]])) {
  for (const ms of few([100, 300], [300])) {
    const score = buildScore([groove(126, 80)]);
    appRun(`app edm 126, two ${ms} ms stalls`, score, rn, Object.assign({ hitches: [{ at: 15.0, ms }, { at: 25.31, ms }] }, cfg), { preset: 'edm', expect: (sc) => ({
      bpmOf: () => 126, posOf: (t) => sc.beatAt(t), okBeats: 8, phaseMs: 60, drops: [],
      check(a, where) { let lo = 1; for (let i = 0; i < a.T.length; i++) if (a.T[i] > 6 && a.conf[i] < lo) lo = a.conf[i]; if (lo < 0.5) fail(where, `lost lock (beatConf ${lo.toFixed(2)})`); },
    }) });
  }
}
printTable('B5 · app cadence: the main thread stalls (field.dt is clamped to 0.1 s, field.time is not)');
}

// off → music → connected but silent → music → off
if (!ALLOC_CHILD && want('B6')) {
  const P = 60 / 126;
  for (const [rn, cfg] of few(APP_RATES, [APP_RATES[2]])) {
    const score = buildScore([groove(126, 64)]);
    const music = makeMusic(score);
    const silent = makeMusic({ kicks: [], snares: [], hats: [], level: (t, out) => { out.bass = out.mids = out.highs = 0; out.gain = 1; return out; } });
    const dur = score.dur;                                   // 30.5 s of music
    // 0-10 off · 10-40.5 music · 40.5-52 connected, silent · 52-82.5 music again · 82.5-95 off
    const shifted = (t0) => ({ at: (t) => music.at(t - t0), fillSpectrum: (sm, t) => music.fillSpectrum(sm, t - t0), spectrum: music.spectrum, waveform: music.waveform });
    const m1 = shifted(10), m2 = shifted(52);
    const musicAt = (t) => (t < 10 ? null : t < 10 + dur ? m1 : t < 52 ? silent : t < 52 + dur ? m2 : null);
    const eng = makeEngine('edm'), brain = makeBrain(), a = makeAudit('transitions');
    const seen = { onAtMusic: 1, idleBefore: 0, idleMid: 0, idleEnd: 0, vkInMusic: 0, onRise: NaN, ts: null };
    runApp(eng, Object.assign({ dur: 95, musicAt }, cfg), (f, d, t) => {
      const o = brain.step(f, d, t); a.step(o, t);
      if ((t > 12 && t < 10 + dur) || (t > 54 && t < 52 + dur)) { if (o.on < seen.onAtMusic) seen.onAtMusic = o.on; if (o.kick && o.kickAmp < 0.5) seen.vkInMusic++; }
      if (t > 9 && t < 10) seen.idleBefore = Math.max(seen.idleBefore, o.idle);
      if (t > 49 && t < 52) seen.idleMid = Math.max(seen.idleMid, o.idle);
      if (t > 93) seen.idleEnd = Math.max(seen.idleEnd, o.idle);
      if (Number.isNaN(seen.onRise) && t > 10 && o.on > 0.9) seen.onRise = t - 10;
    });
    const where = `app off→music→silent→music→off @${rn}`;
    finish(a, where, { truth: eng.fires, rate: rn, expect: {
      // the first kick out of a silence is a drop
      drops: [10, 52], dropTol: 0.13,
      check(a2, w) {
        if (seen.onAtMusic < 0.999) fail(w, `on dipped to ${seen.onAtMusic.toFixed(3)} during music`);
        if (seen.idleBefore < 0.999 || seen.idleMid < 0.999 || seen.idleEnd < 0.999) fail(w, `idle did not come back (${seen.idleBefore.toFixed(2)}, ${seen.idleMid.toFixed(2)}, ${seen.idleEnd.toFixed(2)})`);
        if (seen.vkInMusic) fail(w, `${seen.vkInMusic} virtual kicks during music`);
        if (!(seen.onRise < 0.6)) fail(w, `on took ${seen.onRise} s to rise`);
        seen.ts = tempoStats(a2, { bpmOf: () => 126, posOf: (t) => (t - 52) / P, from: 52, to: 52 + dur - 0.5, firstKick: 52 });
        if (!(seen.ts.okBeats <= 8)) fail(w, `second entry: bpm not within 2% after 8 beats (${f1(seen.ts.okBeats)})`);
      },
    } });
    const last = rows[rows.length - 1];
    last[0] += ` (on rises in ${seen.onRise.toFixed(2)} s)`; last[6] = f1(seen.ts.lockBeats); last[7] = f1(seen.ts.okBeats); last[5] = `${f1(seen.ts.bmin)}..${f1(seen.ts.bmax)}`;
  }
}
printTable('B6 · app cadence: audio off → music → connected but silent → music → off (the first kick out of silence is a drop; bpm / lock / 2% are for the second entry)');

// gain: reactivity must survive a hot and a quiet input
if (!ALLOC_CHILD && want('B7')) {
  for (const gain of [0.4, 1, 2.2]) {
    const score = buildScore([groove(126, 80, { gain })]);
    let lo = 1, hi = 0, loA = 1, hiA = 0;
    appRun(`app edm 126, gain ×${gain}`, score, '60', { display: 60 }, { preset: 'edm',
      onStep(o, t) { if (t > 20) { lo = Math.min(lo, o.bassN); hi = Math.max(hi, o.bassN); loA = Math.min(loA, o.bass); hiA = Math.max(hiA, o.bass); } },
      expect: (sc) => ({ bpmOf: () => 126, posOf: (t) => sc.beatAt(t), okBeats: 8, phaseMs: 45, drops: [],
        check(a, where) {
          if (hi - lo < 0.85) fail(where, `bassN only swings ${lo.toFixed(2)}..${hi.toFixed(2)} (bass ${loA.toFixed(2)}..${hiA.toFixed(2)})`);
          if (a.mean('bassN') < 0.2 || a.mean('bassN') > 0.8) fail(where, `bassN averaged ${a.mean('bassN').toFixed(2)}`);
        } }) });
    rows[rows.length - 1][0] += `: bass ${loA.toFixed(2)}..${hiA.toFixed(2)} → N ${lo.toFixed(2)}..${hi.toFixed(2)}`;
  }
  // react smooth (the app's global low-pass on bands and rms) must not break tempo or edges
  for (const [rn, cfg] of APP_RATES) {
    const score = buildScore([groove(140, 96)]);
    appRun('app default 140, react-smooth 0.7', score, rn, Object.assign({ reactSmooth: 0.7 }, cfg), { preset: 'default', expect: (sc) => ({ bpmOf: () => 140, posOf: (t) => sc.beatAt(t), okBeats: 14, phaseMs: 60, drops: [] }) });
  }
  // a 1024-bin source (Strudel / file), and the bin count changing under us
  const score = buildScore([groove(126, 64)]);
  const m512 = makeMusic(score), m1024 = makeMusic(score, { bins: 1024 });
  const eng = makeEngine('edm'), brain = makeBrain(), a = makeAudit('bins');
  runApp(eng, { display: 60, dur: score.dur, musicAt: (t) => (t < 15 ? m512 : m1024) }, (f, d, t) => { const o = brain.step(f, d, t); a.step(o, t); });
  finish(a, 'app spectrum 512 → 1024 bins mid-run @60', { truth: eng.fires, rate: '60', expect: { bpmOf: () => 126, posOf: (t) => score.beatAt(t), okBeats: 8, drops: [] } });
}
if (!ALLOC_CHILD && rows.length) printTable('B7 · app cadence: input gain, react-smooth, spectrum size');
if (!ALLOC_CHILD && spreadLog.abs > 0) say(`    frame-rate spread of time-averaged outputs over every group above: absolute ≤ ${spreadLog.abs.toFixed(3)} (limit 0.06), self-normalised ≤ ${spreadLog.norm.toFixed(3)} (limit 0.12)`);

// every tempo: steady four-on-the-floor from 80 to 174 bpm in steps of 2, through the app's detector.
// The default preset's 500 ms cooldown makes a different mess of each (see the header of guardian/brain.js):
// every kick below 120, late kicks and slips up to ~133 (at 128–132 the fires alone fit 173 bpm as well —
// 4 beats where 130 has 3), every other kick above. Each run is audited like the ones above.
if (!ALLOC_CHILD && want('B8')) {
  say('\nB8 · app cadence, every tempo from 80 to 174 bpm in steps of 2 (40 s each): edges, tempo within 2% at the right octave, phase');
  const SWEEP = [['default', APP_RATES, 20, 95], ['edm', [APP_RATES[1], APP_RATES[3]], 12, 55]];
  for (const [preset, rates, okLim, phLim] of SWEEP) {
    for (const [rn, cfg] of rates) {
      let slow = 0, slowAt = 0, ph = 0, phAt = 0, lock = 0, lockAt = 0, n = 0, bad = 0;
      for (let bpm = 80; bpm <= 174; bpm += 2) {
        const score = buildScore([groove(bpm, Math.round(40 * bpm / 60 / 4) * 4)]);
        const eng = makeEngine(preset), brain = makeBrain(), a = makeAudit('sweep');
        runApp(eng, Object.assign({ dur: score.dur, music: makeMusic(score) }, cfg), (f, d, t) => { a.step(brain.step(f, d, t), t); });
        const where = `app ${preset} ${bpm} @${rn} (sweep)`, before = fails.length;
        for (const [what, t] of a.bad) fail(where, `${what} (first at t=${t.toFixed(3)})`);
        const t0 = a.T[0] - 1e-9, tol = a.hMax + 0.02;
        const tk = eng.fires.kick.filter((x) => x >= t0);
        matchEvents(where, 'kick', a.kicks, tk, tol);
        matchEvents(where, 'snare', a.snares, eng.fires.snare.filter((x) => x >= t0), tol);
        matchEvents(where, 'hat', a.hats, eng.fires.hat.filter((x) => x >= t0), tol);
        const ts = tempoStats(a, { bpmOf: () => bpm, posOf: (t) => score.beatAt(t), firstKick: tk.length ? tk[0] : 0 });
        if (!(ts.okBeats <= okLim)) fail(where, `bpm not within 2% after ${okLim} beats (took ${f1(ts.okBeats)}; ${f1(a.bpm[a.bpm.length - 1])} at the end)`);
        else if (!(Math.abs(ts.errMax) <= phLim)) fail(where, `beat phase off by up to ${f1(ts.errMax)} ms (limit ${phLim})`);
        if (a.drops.length) fail(where, `${a.drops.length} drops in a steady groove`);
        if (a.max.build > 0.1) fail(where, `build reached ${a.max.build.toFixed(2)} in a steady groove`);
        if (fails.length > before) bad++;
        n++;
        if (ts.okBeats > slow) { slow = ts.okBeats; slowAt = bpm; }
        if (ts.lockBeats > lock) { lock = ts.lockBeats; lockAt = bpm; }
        if (Math.abs(ts.errMax) > Math.abs(ph)) { ph = ts.errMax; phAt = bpm; }
      }
      say(`    ${preset.padEnd(8)} @${rn.padEnd(6)} ${n} tempos: slowest lock ${f1(lock)} beats (${lockAt} bpm), slowest 2% ${f1(slow)} beats (${slowAt} bpm; limit ${okLim}), `
        + `worst phase ${f1(ph)} ms (${phAt} bpm; limit ${phLim}) — ${bad ? bad + ' FAILED' : 'ok'}`);
    }
  }
}

// syncopated kicks at many tempos, both presets: the kicks alone often fit a tempo 4/3 or 5/4 as fast (the
// commonest gap of a 3-3-2 is 1½ beats), and under the default preset's cooldown a kick one beat after
// another is hidden or late from 120 bpm up. Each cell: beats until bpm is within 2% for good.
if (!ALLOC_CHILD && want('B9')) {
  say('\nB9 · app cadence, syncopated kick patterns × preset × tempo (40 s each): beats until bpm is within 2% for good at display 60 / 144 / cap15 (½ = an octave down, allowed where marked)');
  const PATS = [['tresillo 1 (2&) 4', [0, 1.5, 3], [1]], ['broken beat 1 (2&) (3&)', [0, 1.5, 2.5], [1]], ['two-step 1 (3&)', [0, 2.5], [1]],
    ['pick-up 1 2 3 (3&) 4', [0, 1, 2, 2.5, 3], [1]], ['half-time 1 3  [1 or ½]', [0, 2], [1, 0.5]], ['one kick a bar  [1 or ½]', [0], [1, 0.5]]];
  const TEMPI = [92, 110, 126, 130, 140, 160, 174], RATES3 = [APP_RATES[1], APP_RATES[0], APP_RATES[3]], LIM = 24;
  let worst = 0, worstAt = '', nRuns = 0, nBad = 0;
  for (const [pname, pat, alts] of PATS) {
    for (const preset of ['default', 'edm']) {
      let line = `    ${pname.padEnd(25)} ${preset.padEnd(8)}`;
      for (const bpm of TEMPI) {
        const cell = [], mults = [];
        for (const [rn, cfg] of RATES3) {
          const score = buildScore([{ beats: Math.round(40 * bpm / 60 / 4) * 4, bpm, kick: pat, snare: BACKBEAT, hat: OFFBEATS }]);
          const eng = makeEngine(preset), brain = makeBrain(), a = makeAudit('sync');
          runApp(eng, Object.assign({ dur: score.dur, music: makeMusic(score) }, cfg), (f, d, t) => { a.step(brain.step(f, d, t), t); });
          const where = `app ${pname} ${preset} ${bpm} @${rn}`, before = fails.length;
          for (const [what, t] of a.bad) fail(where, `${what} (first at t=${t.toFixed(3)})`);
          const t0 = a.T[0] - 1e-9, tol = a.hMax + 0.02;
          const tk = eng.fires.kick.filter((x) => x >= t0);
          matchEvents(where, 'kick', a.kicks, tk, tol);
          matchEvents(where, 'snare', a.snares, eng.fires.snare.filter((x) => x >= t0), tol);
          matchEvents(where, 'hat', a.hats, eng.fires.hat.filter((x) => x >= t0), tol);
          let ts = null;
          for (const mult of alts) {
            const c = tempoStats(a, { bpmOf: () => bpm, posOf: (t) => score.beatAt(t), firstKick: tk.length ? tk[0] : 0, mult, mod: 0.5 });
            if (!ts || c.okBeats < ts.okBeats) ts = c;
          }
          if (!(ts.okBeats <= LIM)) fail(where, `bpm not within 2% after ${LIM} beats (took ${f1(ts.okBeats)}; ${f1(a.bpm[a.bpm.length - 1])} at the end)`);
          if (a.drops.length) fail(where, `${a.drops.length} drops in a steady pattern`);
          if (a.max.build > 0.25) fail(where, `build reached ${a.max.build.toFixed(2)} in a steady pattern`);
          nRuns++; if (fails.length > before) nBad++;
          if (Number.isFinite(ts.okBeats) && ts.okBeats > worst) { worst = ts.okBeats; worstAt = where; }
          cell.push((ts.mult === 0.5 ? '½' : '') + (Number.isFinite(ts.okBeats) ? Math.max(0, ts.okBeats).toFixed(0) : '—'));
          mults.push(ts.mult);
        }
        if (new Set(mults).size > 1) fail(`app ${pname} ${preset} ${bpm}`, `octave differs across frame rates: ${mults.join(' / ')}`);
        line += ' ' + `${bpm}: ${cell.join('/')}`.padEnd(15);
      }
      say(line);
    }
  }
  say(`    ${nRuns} runs, slowest ${f1(worst)} beats (${worstAt}; limit ${LIM}) — ${nBad ? nBad + ' FAILED' : 'ok'}`);
}

// The app's other detector presets, which nothing above uses: ambient (420 ms cooldown), acoustic (460 ms) and
// metal (110 ms, a high threshold). Same sweep as B8. The bounds are looser, and say what is known to be weak:
// where the music is 2–3% faster than the cooldown allows, a sensitive detector fires at the cooldown's own rate
// for many kicks running (late by more each time) before it slips one, and the brain follows the detector: the
// tempo reads up to 2.6% low and the grid is up to ~125 ms late. So: tempo within 3%, phase within 130 ms.
// The metal preset's threshold trips less and less on this synthetic music as the tempo goes up, and hardly ever
// above ~135 bpm (2–3 fires in 40 s). A run in which the detector fired on fewer than a quarter of the beats is
// counted, audited for range and edges, and not judged for tempo. Where it missed more than a tenth of the kicks,
// `build` is not held to "none in a steady groove" either: to the brain a kick the detector did not report is a
// kick that was not there, so stretches of missed kicks read as the start of a breakdown (the most it reached is
// printed; it has to stay under the 0.30 that would turn the next kick into a drop).
if (!ALLOC_CHILD && want('B12')) {
  say('\nB12 · app cadence, the other detector presets, every tempo from 80 to 174 bpm in steps of 2 (40 s each): edges exact; tempo within 3% for good (2% noted), phase');
  for (const preset of ['ambient', 'acoustic', 'metal']) {
    for (const [rn, cfg] of [APP_RATES[1], APP_RATES[0]]) {
      let slow = 0, slowAt = 0, ph = 0, phAt = 0, n = 0, bad = 0, deaf = 0, deafFrom = 0, over2 = [], patchy = 0, patchyBuild = 0;
      for (let bpm = 80; bpm <= 174; bpm += 2) {
        const score = buildScore([groove(bpm, Math.round(40 * bpm / 60 / 4) * 4)]);
        const eng = makeEngine(preset), brain = makeBrain(), a = makeAudit('sweep');
        runApp(eng, Object.assign({ dur: score.dur, music: makeMusic(score) }, cfg), (f, d, t) => { a.step(brain.step(f, d, t), t); });
        const where = `app ${preset} ${bpm} @${rn} (sweep)`, before = fails.length;
        for (const [what, t] of a.bad) fail(where, `${what} (first at t=${t.toFixed(3)})`);
        const t0 = a.T[0] - 1e-9, tol = a.hMax + 0.02;
        const tk = eng.fires.kick.filter((x) => x >= t0);
        matchEvents(where, 'kick', a.kicks, tk, tol);
        matchEvents(where, 'snare', a.snares, eng.fires.snare.filter((x) => x >= t0), tol);
        matchEvents(where, 'hat', a.hats, eng.fires.hat.filter((x) => x >= t0), tol);
        n++;
        const heard = tk.length / (score.dur * bpm / 60);
        if (heard < 0.25) { deaf++; if (!deafFrom) deafFrom = bpm; if (fails.length > before) bad++; continue; }
        const args = { bpmOf: () => bpm, posOf: (t) => score.beatAt(t), firstKick: tk.length ? tk[0] : 0 };
        const ts = tempoStats(a, Object.assign({ tolBpm: 0.03 }, args)), strict = tempoStats(a, args);
        if (!(ts.okBeats <= 30)) fail(where, `bpm not within 3% after 30 beats (took ${f1(ts.okBeats)}; ${f1(a.bpm[a.bpm.length - 1])} at the end)`);
        else if (!(Math.abs(ts.errMax) <= 130)) fail(where, `beat phase off by up to ${f1(ts.errMax)} ms (limit 130)`);
        if (!(strict.okBeats <= 30)) over2.push(bpm);
        if (a.drops.length) fail(where, `${a.drops.length} drops in a steady groove`);
        if (heard < 0.9) {
          patchy++;
          if (a.max.build > patchyBuild) patchyBuild = a.max.build;
          if (a.max.build >= 0.30) fail(where, `build reached ${a.max.build.toFixed(2)} in a steady groove (the detector reported ${(heard * 100).toFixed(0)}% of the kicks)`);
        } else if (a.max.build > 0.1) fail(where, `build reached ${a.max.build.toFixed(2)} in a steady groove`);
        if (fails.length > before) bad++;
        if (ts.okBeats > slow) { slow = ts.okBeats; slowAt = bpm; }
        if (Math.abs(ts.errMax) > Math.abs(ph)) { ph = ts.errMax; phAt = bpm; }
      }
      say(`    ${preset.padEnd(8)} @${rn.padEnd(4)} ${n - deaf} tempos judged: slowest 3% ${f1(slow)} beats (${slowAt} bpm; limit 30), worst phase ${f1(ph)} ms (${phAt} bpm; limit 130), `
        + `outside 2%: ${over2.length ? over2.join(', ') + ' bpm' : 'none'}`
        + `${patchy ? `; detector missed over a tenth of the kicks in ${patchy} of them, build reached ${patchyBuild.toFixed(2)} there` : ''}`
        + `${deaf ? `; detector all but silent in ${deaf} more (${deafFrom} bpm and up), not judged` : ''} — ${bad ? bad + ' FAILED' : 'ok'}`);
    }
  }
}

// ten minutes of one groove: once locked, nothing may move
if (!ALLOC_CHILD && want('B10')) {
  say('\nB10 · app cadence, 10 minutes of one groove each: from 20 s on the tempo stays within 2%, the octave never changes, the grid never slips, no drop');
  const SOAK = [['four-on-the-floor', FOUR, 126, 'default', 0, {}], ['four-on-the-floor', FOUR, 130, 'default', 1, {}], ['four-on-the-floor', FOUR, 122, 'default', 0, {}],
    ['four-on-the-floor', FOUR, 174, 'default', 3, {}], ['four-on-the-floor', FOUR, 174, 'edm', 1, {}], ['two-step 1 (3&)', [0, 2.5], 174, 'edm', 1, {}],
    ['tresillo 1 (2&) 4', [0, 1.5, 3], 126, 'default', 1, {}], ['humanised ±15 ms, 15% missing', FOUR, 128, 'default', 0, { jitter: 0.015, drop: 0.15, seed: 11 }]];
  for (const [pname, pat, bpm, preset, ri, o2] of SOAK) {
    const [rn, cfg] = APP_RATES[ri];
    const score = buildScore([{ beats: Math.round(600 * bpm / 60 / 4) * 4, bpm, kick: pat, snare: BACKBEAT, hat: OFFBEATS }], o2);
    const eng = makeEngine(preset), brain = makeBrain(), a = makeAudit('soak');
    runApp(eng, Object.assign({ dur: score.dur, music: makeMusic(score) }, cfg), (f, d, t) => { a.step(brain.step(f, d, t), t); });
    const where = `app soak ${pname} ${bpm} ${preset} @${rn}`, before = fails.length;
    for (const [what, t] of a.bad) fail(where, `${what} (first at t=${t.toFixed(3)})`);
    const t0 = a.T[0] - 1e-9, tol = a.hMax + 0.02;
    matchEvents(where, 'kick', a.kicks, eng.fires.kick.filter((x) => x >= t0), tol);
    matchEvents(where, 'snare', a.snares, eng.fires.snare.filter((x) => x >= t0), tol);
    matchEvents(where, 'hat', a.hats, eng.fires.hat.filter((x) => x >= t0), tol);
    let stray = 0, lowConf = 1, off0 = NaN, wander = 0;
    for (let i = 0; i < a.T.length; i++) {
      const t = a.T[i];
      if (t < 20) continue;
      const e = Math.abs(a.bpm[i] - bpm) / bpm;
      if (e > stray) stray = e;
      if (a.conf[i] < lowConf) lowConf = a.conf[i];
      const off = a.cnt[i] + a.ph[i] - score.beatAt(t);       // the grid against the music, in beats
      if (Number.isNaN(off0)) off0 = off;
      if (Math.abs(off - off0) > wander) wander = Math.abs(off - off0);
    }
    if (stray > 0.02) fail(where, `bpm strays ${(stray * 100).toFixed(1)}% from ${bpm} after 20 s`);
    if (wander > 0.25) fail(where, `the grid moved ${wander.toFixed(2)} beats against the music after 20 s`);
    if (lowConf < 0.5) fail(where, `lock lost (beatConf ${lowConf.toFixed(2)})`);
    if (a.drops.length) fail(where, `${a.drops.length} drops in a steady groove`);
    say(`    ${pname.padEnd(30)} ${String(bpm).padEnd(4)} ${preset.padEnd(8)} @${rn.padEnd(6)} kick ${a.kicks.length}/${eng.fires.kick.filter((x) => x >= t0).length}  bpm strays ≤ ${(stray * 100).toFixed(2)}%  grid wanders ≤ ${wander.toFixed(3)} beat  `
      + `lowest beatConf ${lowConf.toFixed(2)}  drops ${a.drops.length} — ${fails.length === before ? 'ok' : 'FAIL'}`);
  }
}

// the top edge of the range. 170–175 bpm is inside: it must be read as it is and stay. Just above it either
// reading (itself, or half) is acceptable, but it has to be one of them, and stay: a brain that flaps between
// 89 and 178 every few seconds is worse than either.
if (!ALLOC_CHILD && want('B11')) {
  say('\nB11 · the top edge of the tempo range, 120 s each: reading at the end, and changes of octave after the first 8 s (per frame at 15 / 30 / 60 fps, app edm @60, app default @144)');
  let nBad = 0;
  for (const bpm of [170, 172, 174, 175, 176, 177, 178, 179, 180, 182]) {
    const inside = bpm <= 175, cells = [];
    const judge = (where, flips, end) => {
      const before = fails.length;
      const asIs = Math.abs(end - bpm) / bpm <= 0.02, half = Math.abs(end - bpm / 2) / (bpm / 2) <= 0.02;
      if (inside ? !asIs : !(asIs || half)) fail(where, `reads ${end.toFixed(1)} at the end`);
      if (flips > (inside ? 0 : 2)) fail(where, `${flips} changes of octave after the first 8 s`);
      if (fails.length > before) nBad++;
      cells.push(`${end.toFixed(1)}${flips ? ` (${flips})` : ''}`);
    };
    for (const fps of [15, 30, 60]) {
      const source = makeFrameSource('steady', bpm), brain = makeBrain();
      let prev = null, flips = 0;
      runFrames(source, { dt: 1 / fps, dur: 120, t0: 0.013 }, (fr, d, t) => {
        const o = brain.step(fr, d, t);
        if (t < 8) return;
        const hi = o.period < 0.5;
        if (prev !== null && hi !== prev) flips++;
        prev = hi;
      });
      judge(`per-frame steady ${bpm} @${fps} (top edge)`, flips, brain.o.bpm);
    }
    for (const [preset, ri] of [['edm', 1], ['default', 0]]) {
      const [rn, cfg] = APP_RATES[ri];
      const score = buildScore([groove(bpm, Math.round(120 * bpm / 60 / 4) * 4)]);
      const eng = makeEngine(preset), brain = makeBrain();
      let prev = null, flips = 0;
      runApp(eng, Object.assign({ dur: score.dur, music: makeMusic(score) }, cfg), (fr, d, t) => {
        const o = brain.step(fr, d, t);
        if (t < 8) return;
        const hi = o.period < 0.5;
        if (prev !== null && hi !== prev) flips++;
        prev = hi;
      });
      judge(`app ${preset} ${bpm} @${rn} (top edge)`, flips, brain.o.bpm);
    }
    say(`    ${String(bpm).padEnd(4)} ${inside ? 'inside ' : 'outside'}  ${cells.map((c) => c.padEnd(11)).join(' ')}`);
  }
  say(`    ${nBad ? nBad + ' FAILED' : 'ok'}`);
}

// ── C · the 32-band spectrum, and robustness ──
if (!ALLOC_CHILD && want('C')) {
  // bins 2 .. 0.7 n, log-spaced: a single hot bin k must light the band it belongs to and nothing two bands away
  let worst = '';
  const sizes = few([512, 1024, 2048, 128], [512, 128]);
  for (const n of sizes) {
    const top = 0.7 * n, ratio = top / 2;
    const edge = (i) => 2 * Math.pow(ratio, i / NSPEC);
    for (const k of [2, 3, 5, 9, 17, 40, 100, 200, 350, 700, 1400].filter((x) => x < top - 1)) {
      const brain = makeBrain(), f = emptyFrame();
      f.spectrum = new Uint8Array(n); f.spectrum[k] = 255; f.rms = 0.2; f.bands.total = 0.2;
      for (let i = 1; i <= 40; i++) brain.step(f, 1 / 60, i / 60);
      const sp = brain.o.spec;
      // reference: the bins joined by straight lines, each band taking the highest point of its stretch
      for (let i = 0; i < NSPEC; i++) {
        const a = edge(i), b = edge(i + 1);
        const dist = k < a ? a - k : k > b ? k - b : 0, ref = Math.max(0, 1 - dist);
        if (Math.abs(sp[i] - ref) > 0.02) worst = `n=${n} bin ${k}: band ${i} (bins ${a.toFixed(2)}..${b.toFixed(2)}) reads ${sp[i].toFixed(3)}, expected ${ref.toFixed(3)}`;
      }
    }
    // flat in, flat out; and fast attack / slow release
    const brain = makeBrain(), f = emptyFrame();
    f.spectrum = new Uint8Array(n).fill(128); f.rms = 0.2; f.bands.total = 0.2;
    for (let i = 1; i <= 60; i++) brain.step(f, 1 / 60, i / 60);
    for (let i = 0; i < NSPEC; i++) if (Math.abs(brain.o.spec[i] - 128 / 255) > 0.01) worst = `n=${n}: flat spectrum reads ${brain.o.spec[i].toFixed(3)} in band ${i}`;
    f.spectrum.fill(255);
    brain.step(f, 1 / 60, 61 / 60); brain.step(f, 1 / 60, 62 / 60); brain.step(f, 1 / 60, 63 / 60);
    const up = brain.o.spec[10];
    f.spectrum.fill(0); f.rms = 0.2;
    brain.step(f, 1 / 60, 64 / 60); brain.step(f, 1 / 60, 65 / 60); brain.step(f, 1 / 60, 66 / 60);
    const down = brain.o.spec[10];
    if (!(up > 0.95)) worst = `n=${n}: attack too slow (${up.toFixed(3)} after 3 frames)`;
    if (!(down > 0.75 * up)) worst = `n=${n}: release too fast (${down.toFixed(3)} 3 frames after ${up.toFixed(3)})`;
  }
  if (worst) fail('spectrum', worst);
  // bytes or levels of 0..1: which, is told off the array of each step. The same sound reads the same in either,
  // and with the two taking turns; one spectrum of the other kind, the first one even, is not remembered
  {
    const src = makeFrameSource('steady', 126), f = emptyFrame(), g = emptyFrame();
    const inBytes = makeBrain(), inLevels = makeBrain(), inTurns = makeBrain(), late = makeBrain();
    const levels = new Float32Array(512), plain = new Array(512).fill(0), blank = new Float32Array(512);
    let apart = 0, left = 0;
    for (let i = 1; i <= 300; i++) {
      src.synth(f, i / 60, 1 / 60);
      for (let j = 0; j < 512; j++) plain[j] = levels[j] = f.spectrum[j] / 255;
      Object.assign(g, f);
      const a = inBytes.step(f, 1 / 60, i / 60).spec;
      g.spectrum = levels; const b = inLevels.step(g, 1 / 60, i / 60).spec;
      g.spectrum = i & 1 ? plain : f.spectrum; const c = inTurns.step(g, 1 / 60, i / 60).spec;
      g.spectrum = i === 1 ? blank : f.spectrum; const d = late.step(g, 1 / 60, i / 60).spec;
      for (let j = 0; j < NSPEC; j++) {
        apart = Math.max(apart, Math.abs(b[j] - a[j]), Math.abs(c[j] - a[j]));
        if (i > 200) left = Math.max(left, Math.abs(d[j] - a[j]));
      }
    }
    if (apart > 1e-6) fail('spectrum', `levels of 0..1 read differently from the same spectrum in bytes (by up to ${apart.toFixed(4)})`);
    if (left > 1e-3) fail('spectrum', `a first spectrum of another kind is remembered (off by ${left.toFixed(3)} three seconds later)`);
  }
  // frame-rate independence of the followers: the same square wave gives the same picture at the same instants
  const snaps = [];
  for (const fps of FRAME_RATES) {
    const brain = makeBrain(), f = emptyFrame(), s = [];
    f.spectrum = new Uint8Array(512); f.rms = 0.2; f.bands.total = 0.2;
    for (let i = 1; i <= 6 * fps; i++) {
      const t = i / fps;
      // the level a frame carries is the level that held during that frame; it changes on whole seconds, which every rate hits
      f.spectrum.fill(Math.floor((i - 1) / fps) % 2 === 0 ? 200 : 40);
      brain.step(f, 1 / fps, t);
      if (i % (fps / 3) === 0 && (i / (fps / 3)) % 3 !== 0) s.push(brain.o.spec[12], brain.o.specN[12]);   // at 1/3 and 2/3 of every second
    }
    snaps.push(s);
  }
  let d = 0;
  for (let r = 1; r < snaps.length; r++) for (let i = 0; i < snaps[0].length; i++) d = Math.max(d, Math.abs(snaps[r][i] - snaps[0][i]));
  if (snaps.some((x) => x.length !== 24)) fail('spectrum', `samples missing (${snaps.map((x) => x.length)})`);
  if (d > 0.02) fail('spectrum', `followers differ by ${d.toFixed(3)} between frame rates`);
  say(`\nC1 · spectrum: bins 2 … 0.7 n → 32 log bands checked for n = ${sizes.join(', ')} (a hot bin lights its own band only; flat in → flat out; attack / release; bytes or levels, the same); `
    + `followers agree across 15 / 30 / 60 / 144 fps to ${d.toFixed(4)} — ${fails.some((x) => x.startsWith('spectrum')) ? 'FAIL' : 'ok'}`);
}
if (!ALLOC_CHILD && want('C')) {
  // garbage in, sane numbers out
  let s = 12345;
  const rnd = () => { s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; };
  const junk = [NaN, undefined, null, -1, 0, 1e-9, 0.3, 1, 7, 1e9, Infinity, -Infinity, '0.5', 'x', '', {}, [], true];
  const pick = () => junk[(rnd() * junk.length) | 0];
  const specs = [null, undefined, new Uint8Array(0), new Uint8Array(1), new Uint8Array(3), new Uint8Array(100).fill(200), new Uint8Array(512).fill(255), new Uint8Array(1024), new Uint8Array(4096).fill(90),
    new Float32Array(32).fill(0.5), new Float32Array(64).fill(NaN), [1, 2, 3, NaN, 'x'], 'spectrum', 42, {},
    new BigInt64Array(64).fill(5n), new BigUint64Array(512), [1n, 2n, 3n, 4n], [Symbol('a'), Symbol('b'), Symbol('c')], [0.5, Symbol('a'), {}, 'x', null, [], 9n, 0.5],
    { length: 8n }, { length: Symbol('n') }, { length: {} }, { length: Infinity }, { length: '64' }];
  const brain = makeBrain();
  let bad = null, t = 0;
  const FUZZ = few(60000, 6000);
  for (let i = 0; i < FUZZ && !bad; i++) {
    const r = rnd();
    const f = r < 0.02 ? null : r < 0.04 ? {} : {
      bands: rnd() < 0.05 ? undefined : { bass: rnd() < 0.3 ? pick() : rnd(), mids: rnd() < 0.3 ? pick() : rnd(), highs: rnd() < 0.3 ? pick() : rnd(), total: rnd() < 0.3 ? pick() : rnd() },
      beat: rnd() < 0.05 ? undefined : { active: rnd() < 0.1 ? pick() : rnd() < 0.05, pulse: rnd() < 0.3 ? pick() : rnd() },
      mids: rnd() < 0.05 ? null : { active: rnd() < 0.05, pulse: rnd() < 0.2 ? pick() : rnd() },
      highs: rnd() < 0.05 ? null : { active: rnd() < 0.1, pulse: rnd() < 0.2 ? pick() : rnd() },
      rms: rnd() < 0.3 ? pick() : rnd(), spectrum: specs[(rnd() * specs.length) | 0],
    };
    const dt = rnd() < 0.15 ? pick() : rnd() < 0.05 ? rnd() * 3 : 1 / 60;
    t = rnd() < 0.05 ? pick() : rnd() < 0.02 ? t - 5 : (typeof t === 'number' && Number.isFinite(t) ? t : 0) + 1 / 60;
    let o;
    try { o = brain.step(f, dt, t); } catch (e) { bad = `threw ${e && e.message} at step ${i}`; break; }
    const re = rangeError(o);
    if (re) bad = `${re} at step ${i}`;
  }
  if (bad) fail('fuzz', bad);
  // a spectrum that claims a billion bins is not walked
  const t9 = performance.now();
  makeBrain().step({ bands: { bass: 0.3, mids: 0.3, highs: 0.2, total: 0.27 }, rms: 0.3, spectrum: { length: 1e9 } }, 1 / 60, 1 / 60);
  if (performance.now() - t9 > 500) fail('fuzz', `a spectrum of absurd length was walked (${(performance.now() - t9).toFixed(0)} ms)`);
  // what stands where a level or a pulse belongs: junk is silence for that step (a total that is no number is the
  // mean of the bands), a string that spells a number is that number, and a flag counts only if it is true
  {
    const A = makeBrain(), B = makeBrain(), h = makeFrameSource('steady', 126), fa = emptyFrame(), fb = emptyFrame();
    const odd = [NaN, Infinity, -Infinity, 'x', '', null, undefined, {}, [], true], PARTS = ['beat', 'mids', 'highs'];
    let differs = '';
    for (let i = 1; i <= 600 && !differs; i++) {
      h.synth(fb, i / 60, 1 / 60);
      if (i % 16 === 3) { fb.highs.active = true; fb.highs.pulse = 1; }         // (this groove has no hat of its own)
      const v = odd[Math.floor(i / 14) % odd.length], junk = i % 7 === 0, spelt = !junk && i % 5 === 0;
      if (junk && i % 2) { fb.bands.bass = fb.bands.highs = fb.rms = fb.highs.pulse = 0; fb.bands.total = fb.bands.mids / 3; }
      else if (junk) fb.bands.mids = fb.mids.pulse = 0;
      else if (spelt) fb.bands.total /= 2;                                      // (not the mean of the bands: it has to be read)
      for (const k in fb.bands) fa.bands[k] = spelt ? String(fb.bands[k]) : fb.bands[k];
      for (const k of PARTS) { fa[k].active = fb[k].active || (junk && v !== true ? v : false); fa[k].pulse = spelt ? String(fb[k].pulse) : fb[k].pulse; }
      fa.rms = spelt ? ` ${fb.rms} ` : fb.rms; fa.spectrum = fb.spectrum;
      if (junk && i % 2) fa.bands.bass = fa.bands.highs = fa.bands.total = fa.rms = fa.highs.pulse = v;
      else if (junk) fa.bands.mids = fa.mids.pulse = v;
      const a = A.step(fa, 1 / 60, i / 60), b = B.step(fb, 1 / 60, i / 60);
      for (const k in b) if (typeof b[k] === 'object' ? !b[k].every((x, j) => x === a[k][j]) : a[k] !== b[k]) differs = `${k} is ${a[k]} for ${b[k]} at step ${i} (${junk ? `${typeof v} ${String(v)} where a level, a pulse or a flag belongs` : 'levels and pulses spelt as strings'})`;
    }
    if (differs) fail('junk', differs);
    if (A.o.kickCount !== h.truth.kick.length) fail('junk', `${A.o.kickCount} kicks heard through it for ${h.truth.kick.length}`);
    if (!(A.o.hatCount > 30)) fail('junk', `only ${A.o.hatCount} hats heard through it`);
    // junk for the level of a source that is silent is not sound
    const mute = makeBrain();
    for (let i = 1; i <= 240; i++) mute.step({ bands: { bass: 0, mids: 0, highs: 0, total: 0 }, rms: odd[i % odd.length], spectrum: new Uint8Array(64) }, 1 / 60, i / 60);
    if (mute.o.on !== 0) fail('junk', `junk for the level of a silent source is heard as sound (on ${mute.o.on})`);
    // an onset is a flag that is true or a pulse that is a number: nothing else in their places is heard as one
    const calm = makeBrain(), other = ['x', {}, [], 1, Infinity, NaN, null, undefined];
    for (let i = 1; i <= 120; i++) {
      const flag = other[i % other.length], w = other[(i >> 3) % other.length], pulse = typeof w === 'number' && w - w === 0 ? 0 : w;
      calm.step({ bands: { bass: 0.3, mids: 0.3, highs: 0.2, total: 0.27 }, beat: { active: flag, pulse }, mids: { active: flag, pulse }, highs: { active: flag, pulse }, rms: 0.3, spectrum: new Uint8Array(64).fill(90) }, 1 / 60, i / 60);
    }
    if (calm.o.kickCount || calm.o.snareCount || calm.o.hatCount || calm.o.on !== 1) fail('junk', `junk where an onset's flag or pulse belongs is heard as one (${calm.o.kickCount} kicks, ${calm.o.snareCount} snares, ${calm.o.hatCount} hats)`);
  }
  // a step on which the frame cannot be read leaves no hit behind: the pulses found again a step later, still
  // fading from the last hit, are not new ones, and the grid does not notice. (between: only steps between the
  // hits are lost. Otherwise any step: a hit that falls in a lost one is heard a step late, by its pulse, and
  // timed to within a step, which the grid may feel for a few beats.)
  for (const fps of few([30, 60, 144], [30, 60])) for (const between of [true, false]) {
    const A = makeBrain(), B = makeBrain(), h = makeFrameSource('steady', 126), f = emptyFrame(), g = emptyFrame();
    const lost = [null, {}, 'beat', 'pulse'], where = `lost step @${fps}${between ? '' : ' (any step)'}`;
    let n = 0, extra = '', apart = 0, due = false;
    for (let i = 1; i <= 40 * fps && !extra; i++) {
      h.synth(f, i / fps, 1 / fps);
      let fa = f;
      if (i > 5 * fps && i % 47 === 0) due = true;
      if (due && !(between && (f.beat.active || f.mids.active || f.highs.active))) {
        due = false;
        const how = lost[n++ % lost.length];
        if (typeof how !== 'string') fa = how;
        else {
          fa = Object.assign(g, f);
          if (how === 'beat') { g.beat = null; g.mids = null; g.highs = null; } else { g.beat = { active: false, pulse: NaN }; g.mids = { active: false }; g.highs = { active: false, pulse: 'x' }; }
        }
      }
      const a = A.step(fa, 1 / fps, i / fps), b = B.step(f, 1 / fps, i / fps);
      if (a.kickCount > b.kickCount || a.snareCount > b.snareCount || a.hatCount > b.hatCount || (between && (a.kickCount < b.kickCount || a.snareCount < b.snareCount || a.hatCount < b.hatCount))) {
        extra = `${a.kickCount} kicks, ${a.snareCount} snares, ${a.hatCount} hats for ${b.kickCount}, ${b.snareCount}, ${b.hatCount} at ${(i / fps).toFixed(2)} s`;
      }
      let e = a.beatCount + a.beatPhase - b.beatCount - b.beatPhase;
      e -= Math.round(e);
      if (Math.abs(e) > apart) apart = Math.abs(e);
    }
    if (extra) fail(where, `the hits heard are not the hits played after a step that could not be read (${extra})`);
    else if (A.o.kickCount !== B.o.kickCount || A.o.snareCount !== B.o.snareCount || A.o.hatCount !== B.o.hatCount) fail(where, `${A.o.kickCount} kicks, ${A.o.snareCount} snares, ${A.o.hatCount} hats heard through ${n} steps that could not be read, for ${B.o.kickCount}, ${B.o.snareCount}, ${B.o.hatCount}`);
    if (n < 12) fail(where, `only ${n} steps were lost`);
    if (apart > (between ? 0.002 : 0.06) || Math.abs(A.o.bpm - B.o.bpm) > (between ? 0.01 : 0.2)) fail(where, `the grid moved by ${apart.toFixed(4)} of a beat (${A.o.bpm.toFixed(2)} bpm for ${B.o.bpm.toFixed(2)})`);
  }
  // dt = 0 forever: nothing stuck, nothing NaN
  const b2 = makeBrain(), f2x = emptyFrame();
  for (let i = 0; i < 100; i++) { const o = b2.step(f2x, 0, 0); const re = rangeError(o); if (re) { fail('dt=0', re); break; } if (o.dt !== 0) { fail('dt=0', `a step of no time was taken as ${o.dt} s`); break; } }
  // no dt at all: the clock alone drives it
  const b2b = makeBrain(), h2b = makeFrameSource('steady', 126), f2b = emptyFrame();
  for (let i = 1; i <= 1200; i++) { h2b.synth(f2b, i / 60, 1 / 60); b2b.step(f2b, undefined, i / 60); }
  if (Math.abs(b2b.o.bpm - 126) > 1) fail('no dt', `bpm ${b2b.o.bpm.toFixed(1)} when only t is given`);
  if (Math.abs(b2b.o.dt - 1 / 60) > 1e-9) fail('no dt', `the step is ${b2b.o.dt} s when only t is given`);
  // the step as it is taken (o.dt): the dt given; the clock's where that was cut short; never more than 1.5 s
  {
    const b = makeBrain(), took = [];
    b.step(f2x, 1 / 60, 100);
    for (const [dt, t] of [[1 / 30, 100 + 1 / 30], [0.1, 100.6], [0.1, 110], [7, 110.1], [0.05, 110.15], [-1, 110.2], [NaN, 110.2]]) took.push(b.step(f2x, dt, t).dt);
    const wantT = [1 / 30, 0.6 - 1 / 30, 1.5, 1.5, 0.05, 0.05, 0];
    if (took.some((v, i) => Math.abs(v - wantT[i]) > 1e-9)) fail('step', `steps were taken as ${took.map((v) => v.toFixed(4)).join(', ')} s, expected ${wantT.map((v) => v.toFixed(4)).join(', ')}`);
  }
  // reset() gives the same run again
  const b3 = makeBrain(), h3 = makeFrameSource('song', 126), outA = [], outB = [];
  runFrames(h3, { dt: 1 / 60, dur: 20 }, (f, d, tt) => { const o = b3.step(f, d, tt); outA.push(o.bass + o.beatPhase + o.build + o.kickEnv + o.spec[5]); });
  b3.reset();
  const h4 = makeFrameSource('song', 126);
  runFrames(h4, { dt: 1 / 60, dur: 20 }, (f, d, tt) => { const o = b3.step(f, d, tt); outB.push(o.bass + o.beatPhase + o.build + o.kickEnv + o.spec[5]); });
  if (outA.some((v, i) => v !== outB[i])) fail('reset', 'a run after reset() differs from the first run');
  // two brains do not share state
  const b5 = makeBrain(), b6 = makeBrain(), h5 = makeFrameSource('steady', 126), h6 = makeFrameSource('steady', 96), f5 = emptyFrame(), f6 = emptyFrame();
  for (let i = 1; i <= 1800; i++) { h5.synth(f5, i / 60, 1 / 60); h6.synth(f6, i / 60, 1 / 60); b5.step(f5, 1 / 60, i / 60); b6.step(f6, 1 / 60, i / 60); }
  if (Math.abs(b5.o.bpm - 126) > 1 || Math.abs(b6.o.bpm - 96) > 1) fail('instances', `two brains interfere: ${b5.o.bpm.toFixed(1)}, ${b6.o.bpm.toFixed(1)}`);
  // options: a different tempo range folds differently
  const b7 = makeBrain({ bpmMin: 60, bpmMax: 130 }), h7 = makeFrameSource('steady', 174), f7 = emptyFrame();
  for (let i = 1; i <= 2400; i++) { h7.synth(f7, i / 60, 1 / 60); b7.step(f7, 1 / 60, i / 60); }
  if (Math.abs(b7.o.bpm - 87) > 1.5) fail('options', `bpmMin/bpmMax 60..130 on 174 bpm gave ${b7.o.bpm.toFixed(1)}, expected 87`);
  // … and options that make no sense (NaN, zero or negative times, a range with no octave in it) are replaced, not obeyed
  const b8 = makeBrain({ bpmMin: 100, bpmMax: 150, idleBpm: 'x', attack: 0, release: -1, normT: NaN, kickT: null, levelT: 0, specAttack: 0, fade: 0, hold: -3, idleKick: 7, rmsOn: NaN, dropT: 0 });
  const h8 = makeFrameSource('song', 126), f8 = emptyFrame();
  let bad8 = null;
  for (let i = 1; i <= 3600 && !bad8; i++) {
    h8.synth(f8, i / 60, 1 / 60);
    const e = rangeError(b8.step(i % 900 < 300 ? null : f8, i % 7 === 0 ? 0 : 1 / 60, i / 60));
    if (e) bad8 = `${e} at step ${i}`;
  }
  if (bad8) fail('options', `nonsense options: ${bad8}`);
  if (!(b8.opts.bpmMax >= b8.opts.bpmMin * 2.1) || !(b8.opts.attack > 0) || !(b8.opts.normT > 0)) fail('options', `nonsense options were kept: ${JSON.stringify(b8.opts)}`);
  // a source may scale its levels and pulses (×0.5, ×2): same edges, and the kick's strength follows
  for (const r of [0.5, 2]) {
    const hh = makeFrameSource('steady', 126), ff = emptyFrame(), sc = emptyFrame(), bb = makeBrain();
    let n = 0, envMax = 0;
    for (let i = 1; i <= 1800; i++) {
      hh.synth(ff, i / 30, 1 / 30);
      sc.bands.bass = ff.bands.bass * r; sc.bands.mids = ff.bands.mids * r; sc.bands.highs = ff.bands.highs * r; sc.bands.total = ff.bands.total * r;
      sc.beat.active = ff.beat.active; sc.beat.pulse = ff.beat.pulse * r; sc.mids.active = ff.mids.active; sc.mids.pulse = ff.mids.pulse * r;
      sc.highs.active = ff.highs.active; sc.highs.pulse = ff.highs.pulse * r; sc.rms = ff.rms * r; sc.spectrum = ff.spectrum;
      const o = bb.step(sc, 1 / 30, i / 30);
      if (o.kick) n++;
      if (o.kickEnv > envMax) envMax = o.kickEnv;
    }
    if (n !== hh.truth.kick.length) fail('scaled', `×${r}: ${n} kick edges for ${hh.truth.kick.length} hits`);
    if (Math.abs(envMax - Math.min(1, r)) > 0.1) fail('scaled', `×${r}: kickEnv peaks at ${envMax.toFixed(2)}`);
    if (Math.abs(bb.o.bpm - 126) > 2) fail('scaled', `×${r}: bpm ${bb.o.bpm.toFixed(1)}`);
  }
  say(`C2 · robustness: ${FUZZ} steps of garbage (NaN / null / strings / odd spectra / dt 0, negative, huge / t backwards) stay in range; an absurd spectrum; junk = silence, spelt numbers = numbers; `
    + `steps that cannot be read leave no hit behind; dt = 0; t only; the step as taken; reset(); two instances; `
    + `bpm range option; nonsense options; scaled input — ${fails.some((x) => /^(fuzz|junk|lost step|dt=0|no dt|step|reset|instances|options|scaled)/.test(x)) ? 'FAIL' : 'ok'}`);
}

// ── D · nothing is made per step ──
// (1) is read off the source, every time. (2) to (4) are measured, with --full, in a process of its own (this
// file again, with --alloc-probe): the checks above feed the brain objects of a dozen shapes, after which the
// engine's property reads go generic and box every number they load, which says something about these checks
// and nothing about a brain that is fed field.audio.
if (ALLOC_CHILD) {
  v8.setFlagsFromString('--expose-gc');
  const gc = vm.runInNewContext('gc');
  let gcs = 0;
  const obs = new PerformanceObserver((list) => { gcs += list.getEntries().length; });
  obs.observe({ entryTypes: ['gc'] });
  const brain = makeBrain(), f = emptyFrame(), ACC = new Float64Array(2);
  f.spectrum = new Uint8Array(512);
  // a driver that allocates nothing itself: music with kick / snare / hat, pad, silence, by arithmetic only
  const synth = (i, mode) => {
    const t = i / 60, bp = t * 2.1, ph = bp - Math.floor(bp);
    const k = mode === 0 ? Math.exp(-ph * 7) : 0, lv = mode === 2 ? 0 : 1;
    f.bands.bass = lv * Math.min(1, 0.3 + 0.5 * k); f.bands.mids = lv * (0.3 + 0.1 * Math.sin(t)); f.bands.highs = lv * (0.2 + 0.1 * Math.sin(t * 1.7));
    f.bands.total = (f.bands.bass + f.bands.mids + f.bands.highs) / 3; f.rms = f.bands.total;
    const on = mode === 0 && ph < 2.1 / 60;
    f.beat.active = on; f.beat.pulse = on ? 1 : f.beat.pulse * 0.89;
    const sn = mode === 0 && (Math.floor(bp) & 1) === 1 && ph < 2.1 / 60;
    f.mids.active = sn; f.mids.pulse = sn ? 1 : f.mids.pulse * 0.89;
    const ht = mode === 0 && ph > 0.5 && ph < 0.5 + 2.1 / 60;
    f.highs.active = ht; f.highs.pulse = ht ? 1 : f.highs.pulse * 0.89;
    const sp = f.spectrum;
    for (let j = 0; j < 512; j += 7) sp[j] = (lv * (200 - j * 0.3) * (0.7 + 0.3 * Math.sin(t * 3 + j))) | 0;
  };
  const spin = (n, i0, mode) => {
    for (let i = i0; i < i0 + n; i++) {
      synth(i, mode);
      const o = brain.step(f, 1 / 60, i / 60);
      ACC[0] += o.kickEnv; ACC[1] += o.beatPhase;
    }
  };
  // One pass = music, pad, silence, from a reset brain. Every pass is the same computation, so from the
  // second or third on no branch is new to the optimiser.
  const SCHED = [0, 1, 2], SEG = 200000, PASS = SEG * SCHED.length;
  let i0 = 0;
  const pass = () => {
    brain.reset();
    f.beat.pulse = 0; f.mids.pulse = 0; f.highs.pulse = 0;
    i0 = 0;
    for (let m = 0; m < SCHED.length; m++) { spin(SEG, i0, SCHED[m]); i0 += SEG; }
  };
  // (2) garbage collections and heap growth, pass by pass
  const passes = [];
  for (let p = 0; p < 6; p++) {
    gc(); await new Promise((r) => setTimeout(r, 15));
    const g0 = gcs, h0 = process.memoryUsage().heapUsed;
    pass();
    const h1 = process.memoryUsage().heapUsed;
    await new Promise((r) => setTimeout(r, 15));
    passes.push({ gcs: gcs - g0, grow: (h1 - h0) / PASS });
  }
  obs.disconnect();
  const t0 = performance.now();
  spin(300000, i0, 0);
  const us = (performance.now() - t0) * 1000 / 300000;
  // every byte allocated while `run` runs (collected or not), by the file of the function that allocated it
  const sampled = async (run) => {
    const session = new inspector.Session();
    session.connect();
    const post = (m, p) => new Promise((res, rej) => session.post(m, p, (e, r) => (e ? rej(e) : res(r))));
    await post('HeapProfiler.startSampling', { samplingInterval: 64, includeObjectsCollectedByMajorGC: true, includeObjectsCollectedByMinorGC: true });
    run();
    const { profile } = await post('HeapProfiler.stopSampling');
    session.disconnect();
    return profile.head;
  };
  const bytes = (head, re) => { let n = 0; (function walk(x) { if (re.test(x.callFrame.url || '')) n += x.selfSize; for (const c of x.children || []) walk(c); })(head); return n; };
  // (3) one brain, one more pass
  let mine = -1, all = -1;
  try { const head = await sampled(pass); mine = bytes(head, /fx\/guardian\/(?:brain|util)\.js$/); all = bytes(head, /^/); } catch (e) { mine = -1; }
  // (4) the quale's own arrangement: two brains behind its senses, with a slider and the performer moving
  const senses = makeSenses({ mode: ['journey', 'deity'], palette: ['drift', 'ember'] });
  const field = {
    params: { mode: 'journey', palette: 'drift', dive: false, auto: true, pace: 1.3, wrath: 0.7, glow: 1.1, trails: 0.3, seed: 7, reactivity: 1.2, poseReactivity: 0.8 },
    audio: f, dt: 1 / 60, time: 0, pose: { people: [{ confidence: 0.9 }] }, channels: { 'pose.rel.head.x': 0.31, 'pose.rel.head.y': -0.17 },
  };
  const SEG2 = 60000, PASS2 = SEG2 * 3;
  let j0 = 0;
  const pass2 = () => {
    for (let m = 0; m < 3; m++) {
      for (let i = j0; i < j0 + SEG2; i++) {
        synth(i, m);
        const t = i / 60;
        field.time = t; field.params.reactivity = 1 + 0.9 * Math.sin(t * 0.7); field.channels['pose.rel.head.x'] = 0.5 * Math.sin(t * 0.4);
        const got = senses.take(field);
        ACC[0] += got.o.kickEnv + got.headX; ACC[1] += got.o.energy + got.dt;
      }
      j0 += SEG2;
    }
  };
  let pair = -1, own = -1;
  try {
    for (let p = 0; p < 3; p++) pass2();
    const head = await sampled(pass2);
    pair = bytes(head, /fx\/guardian\/brain\.js$/); own = bytes(head, /fx\/guardian\/(?:senses|util)\.js$/);
  } catch (e) { pair = -1; }
  process.stdout.write('ALLOC ' + JSON.stringify({ pass: PASS, passes, mine, all, us, pass2: PASS2, pair, own, kicks: brain.o.kickCount, bpm: brain.o.bpm }) + '\n');
  process.exit(0);
}
if (want('D')) {
  // 1 · the source: everything that runs per step
  const grabFrom = (src, name, into) => {
    const m = new RegExp(`function ${name}\\(`).exec(src);
    if (!m) { fail('alloc', `could not find function ${name}`); return; }
    let i = src.indexOf('{', src.indexOf(')', m.index)), depth = 0, j = i;
    for (; j < src.length; j++) { if (src[j] === '{') depth++; else if (src[j] === '}') { depth--; if (depth === 0) break; } }
    into.push([name, src.slice(i + 1, j).replace(/\/\/[^\n]*/g, '')]);
  };
  const read = (file) => readFileSync(new URL(`../src/lib/qualia/fx/guardian/${file}`, import.meta.url), 'utf8');
  const FORBID = [[/\bnew\b/, 'new'], [/=>/, 'arrow function'], [/\bfunction\b/, 'nested function'], [/(?:[=(,:?]|return)\s*\[/, 'array literal'],
    [/(?:[=(,:?]|return)\s*\{/, 'object literal'], [/`/, 'template string'], [/\.\.\./, 'spread / rest'], [/\barguments\b/, 'arguments'],
    [/\.(?:push|pop|shift|slice|map|filter|forEach|reduce|concat|splice|join|split|keys|values|entries|from|of|assign|bind|call|apply|subarray|set|toString|toFixed)\(/, 'allocating method'],
    [/\b(?:Array|Object|String|JSON|Map|Set|Float32Array|Float64Array|Uint8Array|Symbol|Promise|RegExp|Date)\b/, 'constructor / namespace'], [/\btry\b|\bthrow\b/, 'try / throw'],
    [/\bfor\s*\([^;)]*\bof\b/, 'for-of']];
  const FORIN = [/\bfor\s*\([^;)]*\bin\b/, 'for-in'];
  const MATH = /^Math\.(exp|log|sin|cos|sqrt|pow|floor|round|ceil|abs|max|min)$/;
  const WORDS = ['if', 'for', 'while', 'return', 'typeof'];
  const audit = (bodies, forbid, okCall) => {
    let ok = true, lines = 0;
    for (const [name, body] of bodies) {
      lines += body.split('\n').length;
      for (const [re, what] of forbid) { const m = re.exec(body); if (m) { ok = false; fail('alloc', `${what} in ${name}(): …${body.slice(Math.max(0, m.index - 30), m.index + 30).replace(/\s+/g, ' ')}…`); } }
      const CALL = /([A-Za-z_$][\w$.]*)\s*\(/g;
      let m;
      while ((m = CALL.exec(body))) if (!okCall.has(m[1]) && !MATH.test(m[1])) { ok = false; fail('alloc', `call to ${m[1]}() in ${name}()`); }
    }
    return [ok, lines];
  };
  // the brain: every call made per step is to one of the audited functions or to Math…
  const PER_STEP = ['step', 'run', 'hit', 'scorePeriod', 'induce', 'fitGrid'], bodies = [];
  PER_STEP.forEach((name) => grabFrom(read('brain.js'), name, bodies));
  let [srcOk, lines] = audit(bodies, FORBID.concat([FORIN]), new Set([...PER_STEP, 'num', ...WORDS]));
  for (const [name, body] of bodies) {
    let m;
    // …no number travels as an argument of a call between them (it would be boxed whenever the call is not inlined)…
    const ARGS = /\b(run|hit|scorePeriod|induce|fitGrid)\(([^()]*)\)/g;
    while ((m = ARGS.exec(body))) for (const arg of m[2].split(',').map((x) => x.trim())) if (!/^(B|S|FL|kT|kW|hT|hQ|hW|audio|null|kn|hn|n|CK|CS|CH|kAct|sAct|hAct)$/.test(arg)) { srcOk = false; fail('alloc', `argument ${arg} of ${m[1]}() in ${name}() may be a double`); }
    // …and the guard for what comes from outside, num(), is only handed what is not a number
    const NUM = /[^;\n]*\bnum\(/g;
    while ((m = NUM.exec(body))) if (!/typeof y === 'number' \? \(.*\) : num\($/.test(m[0]) && !/typeof y === 'string'\) inT = num\($/.test(m[0])) { srcOk = false; fail('alloc', `num() may be handed a number in ${name}(): …${m[0].trim().slice(-60)}…`); }
  }
  say(`\nD · allocation: (1) source of ${PER_STEP.join(', ')} in brain.js (${lines} lines): no new / literals / closures / allocating calls, only Math and each other called, no number handed to a call — ${srcOk ? 'ok' : 'FAIL'}`);
  // the senses and the helpers they use: the same, but for the one loop over params this file does not know
  // (where a param's name is noted the first time it is seen, and never again)
  const sBodies = [];
  ['take', 'hearing', 'flag'].forEach((name) => grabFrom(read('senses.js'), name, sBodies));
  grabFrom(read('util.js'), 'num', sBodies);
  const [sOk, sLines] = audit(sBodies, FORBID, new Set(['num', 'flag', 'ease', 'hearing', 'hear.step', 'alone.step', 'known.has', 'numbers.has', 'numbers.add', 'includes', 'INK.test', 'Number', ...WORDS]));
  say(`    source of take, hearing, flag in senses.js and num in util.js (${sLines} lines): no new / literals / closures / allocating calls — ${sOk ? 'ok' : 'FAIL'}`);

  // 2, 3, 4 · measured in a fresh process
  if (WHOLE) {
    const child = spawnSync(process.execPath, [fileURLToPath(import.meta.url), '--alloc-probe'], { encoding: 'utf8', timeout: 240000 });
    const line = (child.stdout || '').split('\n').find((x) => x.startsWith('ALLOC '));
    if (!line) fail('alloc', `the probe process gave no result (${(child.stderr || '').slice(0, 200)})`);
    else {
      const r = JSON.parse(line.slice(6));
      const tail = r.passes.slice(-3), worst = Math.max(...tail.map((x) => x.grow)), gcTail = tail.reduce((n, x) => n + x.gcs, 0);
      if (worst > 0.05) fail('alloc', `heap grew ${worst.toFixed(3)} bytes per step in steady state`);
      if (gcTail > 0) fail('alloc', `${gcTail} garbage collections during the last ${3 * r.pass} steps (per pass: ${r.passes.map((x) => x.gcs).join(', ')})`);
      if (r.mine < 0 || r.mine / r.pass > 0.05) fail('alloc', `${r.mine} bytes attributed to the brain over ${r.pass} steps`);
      if (r.pair < 0 || r.pair / r.pass2 > 0.05) fail('alloc', `${r.pair} bytes attributed to the two brains of the senses over ${r.pass2} frames`);
      say(`    (2) measured in a fresh process: ${r.passes.length} identical passes of ${r.pass} steps (music, pad, silence). `
        + `Garbage collections per pass: ${r.passes.map((x) => x.gcs).join(', ')}; heap growth over the last three: ≤ ${Math.max(0, worst).toFixed(4)} bytes/step — ${worst > 0.05 || gcTail > 0 ? 'FAIL' : 'ok'}`);
      say(`        (the collections of the first passes are the engine warming up: until it has optimised run(), and each time it meets a branch it has not compiled, it interprets, and the interpreter boxes every number)`);
      say(`    (3) sampling heap profiler over one more pass, collected objects included: ${r.mine} bytes attributed to the brain (${r.all} in the whole process) — ${r.mine < 0 || r.mine / r.pass > 0.05 ? 'FAIL' : 'ok'}`);
      say(`    (4) the same through the senses (two brains, a slider and the performer moving), ${r.pass2} frames: ${r.pair} bytes attributed to the brains — ${r.pair < 0 || r.pair / r.pass2 > 0.05 ? 'FAIL' : 'ok'}; `
        + `${(r.own / r.pass2).toFixed(1)} bytes a frame to the senses themselves (numbers boxed where the engine does not fold num() into its caller; not asserted)`);
      say(`    cost: ${r.us.toFixed(2)} µs per step with music, including the probe's own synth (node ${process.version})`);
    }
  }
}

// ── E · what the picture hears ──
// The two brains of guardian/senses.js and the `reactivity` slider, behind the app's detector: the levels the
// worlds are drawn with at a quiet input and a hot one, the beat grid through a breakdown and after a groove
// that ends, and the two ends of the slider.
function picture(music, dur, { preset = 'edm', params = {}, off = false } = {}, onFrame) {
  const senses = makeSenses(), field = { params, audio: null, dt: 0, time: 0 };
  runApp(makeEngine(preset), { display: 60, dur, music }, (f, d, t) => {
    field.audio = off ? null : f; field.dt = d; field.time = t;
    onFrame(senses.take(field).o, senses, t, d);
  });
  return senses;
}
if (!ALLOC_CHILD && want('E')) {
  say('\nE · what the picture hears (guardian/senses.js behind the app\'s detector, 60 fps)');
  const LEVELS = ['energy', 'bass', 'mids', 'highs', 'kickEnv'];
  const song = (bpm, gain, loops) => buildScore([
    groove(bpm, 32, { gain }),
    { beats: 16, bpm, kick: null, snare: null, hat: OFFBEATS, level: { bass: 0.17, mids: 0.24, highs: 0.10 }, rise: 1, gain },
    groove(bpm, 16, { level: { bass: 0.36, mids: 0.34, highs: 0.17 }, gain: 1.1 * gain }),
  ], { loops });

  // E1 · the song at three input gains: once the source's usual level is known (from the second round on) its
  // groove is drawn as lively at ×0.4 as at ×2.2, the breakdown still stands below the groove, every drop is
  // heard, and the grid stays trusted from the last kick to the drop
  say('    E1 · song (32 beats groove, 16 breakdown, 16 drop): energy the picture gets in groove / breakdown, the brain\'s own in the same, least trust in the grid from 6 beats into the breakdown to the drop (picture / brain alone)');
  const LOOPS = few(4, 3);
  for (const preset of few(['edm', 'default'], ['edm'])) for (const bpm of few([126, 140], [126])) {
    const byGain = [];
    for (const gain of few([0.4, 1, 2.2], [0.4, 2.2])) {
      const P = 60 / bpm, where = `picture: song ${preset} ${bpm} ×${gain}`;
      let g = 0, gn = 0, br = 0, bn = 0, raw = 0, rawBr = 0, trust = 1, own = 1, top = 0;
      const drops = [];
      picture(makeMusic(song(bpm, gain, LOOPS)), LOOPS * 64 * P - 0.01, { preset }, (o, senses, t) => {
        const b = (t / P) % 64, settled = t >= 64 * P;
        if (settled && ((b > 2 && b < 31) || (b > 50 && b < 63))) { g += o.energy; raw += senses.hear.energy; gn++; }
        if (settled && b > 34 && b < 47) { br += o.energy; rawBr += senses.hear.energy; bn++; }
        if (b >= 38 && b < 47.9) { if (o.beatConf < trust) trust = o.beatConf; if (senses.hear.beatConf < own) own = senses.hear.beatConf; }
        if (o.drop) drops.push(t);
        for (const k of LEVELS) if (o[k] > top) top = o[k];
        const bad = rangeError(senses.hear); if (bad) fail(where, bad);
      });
      g /= gn; br /= bn; raw /= gn; rawBr /= bn;
      byGain.push({ gain, g, raw });
      // the default preset's cooldown (500 ms) passes every other kick or lets them slip above 120 bpm: with a
      // clipped input on top of that the grid is already lost when the build begins, and there is nothing to hold
      const frail = preset === 'default' && gain > 2;
      if (!(br < 0.85 * g)) fail(where, `the breakdown (${br.toFixed(3)}) does not stand below the groove (${g.toFixed(3)})`);
      if (!frail && !(trust >= 0.5)) fail(where, `the grid was let go in the breakdown (trust ${trust.toFixed(2)}, the brain's own ${own.toFixed(2)})`);
      if (!(top <= 1)) fail(where, `a level reached ${top}`);
      const want = Array.from({ length: LOOPS }, (_, k) => (48 + 64 * k) * P);
      if (drops.length !== LOOPS || drops.some((t, k) => Math.abs(t - want[k]) > 0.15)) fail(where, `drops at ${drops.map((t) => t.toFixed(2)).join(', ')} s, expected ${want.map((t) => t.toFixed(2)).join(', ')}`);
      say(`        ${preset.padEnd(8)} ${String(bpm).padEnd(4)} ×${String(gain).padEnd(4)} picture ${g.toFixed(3)} / ${br.toFixed(3)}   brain ${raw.toFixed(3)} / ${rawBr.toFixed(3)}   trust ${trust.toFixed(2)} / ${own.toFixed(2)}${frail && trust < 0.5 ? '  (not held: see above)' : ''}   drops ${drops.length}`);
    }
    const gs = byGain.map((x) => x.g), raws = byGain.map((x) => x.raw);
    if (Math.max(...gs) > 1.2 * Math.min(...gs)) fail(`picture: song ${preset} ${bpm}`, `the groove is drawn at ${gs.map((x) => x.toFixed(3)).join(' / ')} for input gains ${byGain.map((x) => x.gain).join(' / ')}`);
    if (!(Math.max(...raws) > 2.5 * Math.min(...raws))) fail(`picture: song ${preset} ${bpm}`, `the input gains did not reach the brain (${raws.map((x) => x.toFixed(3)).join(' / ')})`);
  }

  // E2 · a groove that ends is not a breakdown: the grid is let go as the brain lets it go
  say('    E2 · 64 beats of groove, then no kick any more: seconds for which the picture goes on trusting the grid');
  const ENDS = [
    ['a flat pad', { kick: null, snare: null, hat: null, level: { bass: 0.2, mids: 0.26, highs: 0.12 } }],
    ['a quiet pad', { kick: null, snare: null, hat: null, level: { bass: 0.08, mids: 0.12, highs: 0.05 } }],
    ['hats and snare go on', { kick: null, snare: BACKBEAT, hat: OFFBEATS }],
    ['a louder pad', { kick: null, snare: null, hat: null, level: { bass: 0.3, mids: 0.4, highs: 0.25 } }],
    ['a pad that swells', { kick: null, snare: null, hat: null, level: { bass: 0.17, mids: 0.24, highs: 0.10 }, rise: 0.5 }],
    ['silence', { kick: null, snare: null, hat: null, level: { bass: 0, mids: 0, highs: 0 } }],
  ];
  for (const preset of few(['edm', 'default'], ['edm'])) for (const [name, after] of few(ENDS, [ENDS[4]])) {
    const P = 60 / 126, end = 64 * P, where = `picture: ${preset} 126, then ${name}`;
    let before = 1, until = 0;
    picture(makeMusic(buildScore([groove(126, 64), Object.assign({ beats: 84, bpm: 126 }, after)])), 148 * P - 0.01, { preset }, (o, senses, t) => {
      if (t > end - 8 * P && t < end && o.beatConf < before) before = o.beatConf;
      if (t >= end && o.beatConf >= 0.5) until = t - end;
    });
    if (!(before >= 0.5)) fail(where, `the grid was not trusted while the groove played (${before.toFixed(2)})`);
    if (!(until < 14)) fail(where, `the grid was still trusted ${until.toFixed(1)} s after the last kick`);
    say(`        ${preset.padEnd(8)} then ${name.padEnd(22)} ${until.toFixed(1)} s`);
  }

  // E3 · the ends of the slider. At 0 the picture is, number for number, the picture of the audio off, while the
  // ears go on hearing; at 2 a hot input still stays inside 0..1
  {
    const P = 60 / 126, dur = few(96, 48) * P, music = () => makeMusic(song(126, 1, 2));
    const SAME = ['on', 'energy', 'bass', 'mids', 'highs', 'kickEnv', 'beatConf', 'build', 'drop', 'dropEnv', 'calm'], ARRAYS = ['spec', 'kicks', 'kickAmps'];
    const offRun = [];
    picture(music(), dur, { off: true }, (o) => { offRun.push(SAME.map((k) => o[k]).concat(...ARRAYS.map((k) => Array.from(o[k])))); });
    let n = 0, differs = '', heardBpm = 0, heardOn = 0;
    picture(music(), dur, { params: { reactivity: 0 } }, (o, senses) => {
      const ref = offRun[n++], got = SAME.map((k) => o[k]).concat(...ARRAYS.map((k) => Array.from(o[k])));
      if (!differs) for (let i = 0; i < ref.length; i++) if (got[i] !== ref[i]) { differs = `frame ${n}: ${i < SAME.length ? SAME[i] : 'spec / kicks'} is ${got[i]} for ${ref[i]}`; break; }
      if (o.period !== senses.hear.period || o.beatCount !== senses.hear.beatCount || o.barPhase !== senses.hear.barPhase) differs = differs || `frame ${n}: the beat grid is not the listening brain's`;
      heardBpm = senses.hear.bpm; heardOn = senses.hear.on;
    });
    if (differs) fail('picture: reactivity 0', `not the picture of the audio off: ${differs}`);
    if (Math.abs(heardBpm - 126) > 2 || heardOn < 0.999) fail('picture: reactivity 0', `the ears stopped hearing (bpm ${heardBpm.toFixed(1)}, on ${heardOn.toFixed(2)})`);
    let top = 0, where = '';
    picture(makeMusic(buildScore([groove(126, 64, { gain: 2.2 })])), 64 * P - 0.01, { params: { reactivity: 2 } }, (o) => {
      for (const k of LEVELS) if (!(o[k] <= top)) { top = o[k]; where = k; }
      for (let i = 0; i < NSPEC; i++) if (!(o.spec[i] <= top)) { top = o.spec[i]; where = `spec[${i}]`; }
    });
    if (!(top <= 1 && top > 0.9)) fail('picture: reactivity 2', `a hot input at full listening reaches ${top} (${where})`);
    say(`    E3 · reactivity 0 over ${n} frames of the song: every number the picture is driven by equals the audio off, the ears hear ${heardBpm.toFixed(1)} bpm; reactivity 2 with the input at ×2.2: top ${top.toFixed(3)} (${where})`);
  }

  // E4 · sound that is barely there (a line left open with nothing playing on it): the ears hear it from an rms of
  // 0.01 on, but it is no picture by itself. The idle clock makes up the rest, so the picture is not left with
  // next to nothing in it, and nothing steps at the ears' gate
  {
    const DUR = WHOLE ? 90 : 50;
    say(`    E4 · a beatless level L (rms 0.65 L): how much of the picture is what was heard, its energy, the idle clock's kick waves in ${DUR} s`);
    const hush = (L) => makeMusic(buildScore([{ beats: 192, bpm: 126, kick: null, snare: null, hat: null, level: { bass: L, mids: L, highs: L } }]));
    const run = (L) => {
      const r = { L, energy: 0, waves: 0, on: 0, heard: 0 };
      let n = 0, newest = 30;
      picture(L > 0 ? hush(L) : null, DUR, { off: !(L > 0) }, (o, senses, t) => {
        if (o.kicks[0] < newest) r.waves++;
        newest = o.kicks[0];
        if (t > 20) { r.energy += o.energy; r.on += o.on; n++; r.heard = senses.hear.on; }
      });
      r.energy /= n; r.on /= n;
      say(`        L ${L.toFixed(3)}   heard ${r.heard.toFixed(2)}   in the picture ${r.on.toFixed(2)}   energy ${r.energy.toFixed(3)}   waves ${r.waves}`);
      return r;
    };
    const off = run(0), under = run(0.012), over = run(0.02);
    if (under.heard !== 0 || over.heard < 0.999) fail('picture: faint', `the ears' gate is not between rms 0.008 and 0.013 (on ${under.heard}, ${over.heard})`);
    if (Math.abs(over.energy - under.energy) > 0.25 * off.energy || Math.abs(over.waves - under.waves) > 2) fail('picture: faint', `the picture steps at the ears' gate (energy ${under.energy.toFixed(3)} under it, ${over.energy.toFixed(3)} over; ${under.waves} and ${over.waves} kick waves)`);
    // (a source takes the picture over as it grows as loud as the idle clock is: 0.13 on average)
    let less = 0;
    for (const r of [over].concat(few([0.05, 0.09, 0.16], [0.16]).map(run))) {
      const share = Math.min(1, r.L / off.energy);
      if (r.heard < 0.999 || Math.abs(r.on - share) > 0.12 || !(r.on > less)) fail('picture: faint', `at a level of ${r.L} the picture is ${r.on.toFixed(2)} what was heard, expected ${share.toFixed(2)}`);
      if (!(r.energy > 0.7 * off.energy)) fail('picture: faint', `at a level of ${r.L} the picture has far less in it (energy ${r.energy.toFixed(3)}) than with the audio off (${off.energy.toFixed(3)})`);
      less = r.on;
    }
    if (!(less > 0.999)) fail('picture: faint', `a source as loud as the idle clock does not have the picture to itself (${less.toFixed(2)})`);
  }

  // E5 · what a beat taught about its source is kept for half a minute after the last trusted beat, then let go:
  // what plays by then is taken at the level it comes in at
  {
    say('    E5 · 64 beats of groove at an input gain, then a pad at ×1 with no beat: what levels are multiplied by at the last kick, 15 s, 30 s and 160 s after it');
    for (const gain of few([0.4, 2.2], [0.4])) {
      const P = 60 / 126, end = 64 * P;
      const g = { taught: 0, early: 0, kept: 0, late: 0 };
      picture(makeMusic(buildScore([groove(126, 64, { gain }), { beats: 340, bpm: 126, kick: null, snare: null, hat: null, level: { bass: 0.2, mids: 0.26, highs: 0.12 } }])), end + 160, { preset: 'edm' }, (o, senses, t) => {
        if (t <= end) g.taught = senses.gain;
        if (t <= end + 15) g.early = senses.gain;
        if (t <= end + 30) g.kept = senses.gain;
        g.late = senses.gain;
      });
      const far = (x) => (gain < 1 ? x > 1.4 : x < 0.8), where = `picture: a beat at ×${gain}, then none`;
      if (!far(g.taught)) fail(where, `the beat did not teach its level (levels are taken ×${g.taught.toFixed(2)})`);
      if (!far(g.kept) || Math.abs(g.kept / g.early - 1) > 0.06) fail(where, `what the beat taught was not kept for half a minute (×${g.early.toFixed(2)} after 15 s, ×${g.kept.toFixed(2)} after 30 s)`);
      if (Math.abs(g.late - 1) > 0.05) fail(where, `what the beat taught was not let go (levels are still taken ×${g.late.toFixed(2)} 160 s after the last kick)`);
      say(`        ×${String(gain).padEnd(4)} ${g.taught.toFixed(2)}   ${g.early.toFixed(2)}   ${g.kept.toFixed(2)}   ${g.late.toFixed(2)}`);
    }
  }
}

// ── how long does locking take ──
if (lockLog.length) {
  say('\nLocking, in beats after the first kick (lock = beatConf ≥ 0.5; 2% = bpm inside ±2% of the truth for good), over the asserted rows above:');
  const groups = new Map();
  for (const r of lockLog) { if (!groups.has(r.group)) groups.set(r.group, []); groups.get(r.group).push(r); }
  for (const [g, rs] of groups) {
    const lk = rs.map((r) => r.lock).filter(Number.isFinite), ok = rs.map((r) => r.ok).filter(Number.isFinite);
    say(`    ${g.padEnd(60)} lock ${f1(Math.min(...lk))}–${f1(Math.max(...lk))}   2% ${f1(Math.min(...ok))}–${f1(Math.max(...ok))}   (${rs.length} runs)`);
  }
}

// ── verdict ──
if (fails.length) {
  console.log(`check-qualia-guardian-ears: ${fails.length} check(s) FAILED`);
  const shown = VERBOSE ? fails : fails.slice(0, 60);
  for (const x of shown) console.log('  ✗ ' + x);
  if (shown.length < fails.length) console.log(`  … and ${fails.length - shown.length} more (-v for all)`);
  process.exit(1);
}
say(`\n${audited} runs audited step by step`);
console.log(ONLY.length ? `check-qualia-guardian-ears: section(s) ${ONLY.join(', ')} good (a partial run)` : 'check-qualia-guardian-ears: all good');
