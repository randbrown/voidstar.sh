// Strudel-facing looper bindings: `track()` / `tape()`, the inline `._wave()`
// and `._rigscope()` widgets, and the background `rigscope()`.
//
//   stack(
//     s("bd*4, ~ sd"),
//     track('a', 4)._wave(viz()),     // no take yet → capture 4 cycles, then loop it
//   )
//   s("hh*8")._rigscope(viz.thin())   // live scope of the rig output, under the line
//   rigscope()                        // …or across the stage, behind the code
//
// `track(name, cycles)` is a DECLARATION, like everything else in a Strudel
// buffer: it says "a take called `name`, `cycles` long, is looping". The
// looper is brought in line with the declarations each time an evaluate
// SUCCEEDS:
//
//   declared, no take (or the declaration changed) → capture one: count in to
//                                  the next `snap` downbeat, record exactly
//                                  `cycles`, loop it (looper.code.capture)
//   declared, take exists, stopped → play it, dropped in at its locked phase
//   declared, already looping      → nothing (re-evaluating never re-records)
//   no longer declared             → stop it (the take is kept)
//
// A failed evaluate changes nothing — Strudel keeps the old pattern running
// and so do we, so a typo can't kill a loop. Only tracks DECLARED here are
// ever stopped by code; takes made in the rig panel are never touched.
//
// To re-record: bump `take` (track('a', 4, { take: 2 })), change the length,
// or delete the track in the rig panel and evaluate again.
//
// `tape(name, cycles)` declares the same take but has STRUDEL play it, as a
// sample, instead of the rig voice — so it takes Strudel's functions and
// effects: tape('a', 4).chop(8).rev().room(.5).delay(.3). Every named take is
// registered as the sound `loop_<name>` (s("loop_a") works too); tape() is
// s("loop_a").loopAt(cycles), shifted so each pass starts on the cycles the
// take was recorded on. Takes with no name (grabbed / recorded in the panel)
// are reached by panel row: tape(2), s("loop_2") — a reference that never
// records or touches the row's rig voice; qualia.looper.name(2, 'riff') gives
// one a name. A take declared by tape() alone is silent in the rig;
// declared by both, both play. Switching a take between the two engines
// happens on its next loop boundary (looper.code.handover / playAtBoundary),
// and a take captured for tape() is bridged by the rig voice until that
// boundary, so it's heard as soon as it lands.
//
// The rig runs in its own AudioContext, so Strudel's stock _scope/_pianoroll
// can't see it; the two widgets here draw from the looper's own takes and
// analysers. They register through the same registerWidget() hook Strudel's
// widgets use, so the transpiler places them under the line like any other.
//
// `rigscope()` is the stage-sized one — Strudel's `.scope()` for the rig. It
// is declared like track(): the strips on screen are whatever the last
// successful evaluate called for, and they clear when Strudel stops. Each
// strip is its own canvas, layered right above Strudel's draw canvas
// (#test-canvas) rather than painted into it: `.scope()` and `.pianoroll()`
// each wipe that whole canvas every frame, so sharing it would leave whichever
// painter ran last. Colours default to the theme's (rig-colors.js).
//
// The declaration logic at the top is pure (no DOM, no audio) and exercised
// by scripts/check-qualia-looper-strudel.mjs.

import { createLooperRenderer } from './looper-render.js';
import { idleTrace } from './scope-draw.js';
import { rigColors } from './rig-colors.js';
import { encodeWav } from './wav.js';

// ── pure: declarations ─────────────────────────────────────────────────────

/** The editor mini-notates double-quoted strings, so track("a") hands us a
 *  Pattern rather than 'a'. Take its first value at cycle 0. */
export function unpattern(v) {
  if (v && typeof v.queryArc === 'function') {
    try { v = v.queryArc(0, 1)[0]?.value; } catch { v = undefined; }
  }
  return v;
}

const NAME_RE = /^[A-Za-z_][\w-]{0,23}$/;
/** Is this a valid track name ('a', 'verse', 'pad_2' — not starting with a digit)? */
export const isTrackName = (v) => typeof v === 'string' && NAME_RE.test(v);

/**
 * A rig-panel row reference — tape(2), tape('2'), tape("2") — as its digit
 * string ('2'), else null. Row numbers are how takes that have no name
 * (grabbed or recorded in the panel) are reached from code.
 */
export function rowRef(v) {
  v = unpattern(v);
  if (typeof v === 'number') return Number.isInteger(v) && v >= 1 && v <= 999 ? String(v) : null;
  if (typeof v === 'string' && /^\s*\d{1,3}\s*$/.test(v)) { const n = +v; return n >= 1 ? String(n) : null; }
  return null;
}
const clampInt = (v, lo, hi) => Math.max(lo, Math.min(hi, Math.round(v)));

/**
 * Validate one track() call.
 * @returns {{ name, cycles, snap, lead, take, sig, gain, mute } | { error: string }}
 *   cycles is null for a bare track('a') (a reference: play it if it exists).
 *   `sig` identifies the take the declaration asks for — a take captured for a
 *   different sig is re-recorded. `gain` (0..2) / `mute` are the rig voice's
 *   code-side mix; they never trigger a re-take.
 */
export function normalizeDecl(name, cycles, opts) {
  name = unpattern(name);
  cycles = unpattern(cycles);
  if (typeof name !== 'string' || !NAME_RE.test(name.trim())) {
    const row = rowRef(name) ? ` (a rig-panel row number: play it with tape(${rowRef(name)}), or name it with qualia.looper.name(${rowRef(name)}, 'riff'))` : '';
    return { error: `track(): the name must be a word like 'a' or 'verse' (letters, digits, _ or -, not starting with a digit) — got ${JSON.stringify(name)}${row}` };
  }
  name = name.trim();
  const o = (opts && typeof opts === 'object') ? opts : {};
  let n = null;
  if (cycles !== undefined && cycles !== null) {
    const c = Number(cycles);
    if (!Number.isFinite(c) || c < 1) return { error: `track('${name}'): cycles must be a whole number from 1 to 64 — got ${JSON.stringify(cycles)}` };
    n = clampInt(c, 1, 64);
  }
  const num = (v, d) => { v = Number(unpattern(v)); return Number.isFinite(v) ? v : d; };
  const snap = n == null ? null : clampInt(num(o.snap, n), 1, 64);
  const lead = Math.max(0, Math.min(16, num(o.lead, 1)));
  const take = num(o.take, 0);
  const gain = Math.max(0, Math.min(2, num(o.gain, 1)));
  const m = unpattern(o.mute);
  const mute = m === true || m === 1 || m === 'on' || m === 'true';
  return { name, cycles: n, snap, lead, take, sig: n == null ? null : `${n}:${take}`, gain, mute };
}

/**
 * Fold one track() ('rig') or tape() ('tape') call into the evaluate's
 * declaration for that name. The take's identity comes from whichever call
 * gave a length (the later one wins); `rig` / `tape` say which engines play it.
 */
export function mergeDecl(prev, d, kind) {
  const out = prev ? { ...prev }
    : { name: d.name, cycles: null, snap: null, lead: 1, take: 0, sig: null, gain: 1, mute: false, rig: false, tape: false };
  if (d.cycles != null) {
    out.cycles = d.cycles; out.snap = d.snap; out.lead = d.lead; out.take = d.take; out.sig = d.sig;
  }
  if (kind === 'tape') out.tape = true;
  else { out.rig = true; out.gain = d.gain; out.mute = d.mute; }
  return out;
}

/** The Strudel sound a named take is registered as. */
export const SOUND_PREFIX = 'loop_';
export const soundName = (name) => SOUND_PREFIX + name;

/** Cycles to shift tape()'s loopAt pattern by so each pass starts where the
 *  take's head was recorded (anchor ≡ offset, mod its length). */
export function tapeOffset(anchor, cycles) {
  const N = cycles > 0 ? cycles : 1;
  const a = Number.isFinite(anchor) ? anchor : 0;
  const r = a % N;
  return (r < 0 ? r + N : r) + 0;
}

/**
 * What to do to bring the looper in line with one successful evaluate.
 * @param decls  Map<name, decl> declared by this evaluate (see mergeDecl)
 * @param prev   Map<name, decl> of the previous successful evaluate
 * @param infoOf (name) => looper.code.info(name) — null when no such track
 * @param queuedSigOf (name) => sig of a capture already waiting for the recorder
 * @returns [{ type, name, decl? }] — type is one of
 *   release         stop the rig voice now (the line is gone)
 *   capture         record a take for this declaration
 *   play            start the rig voice now, at its locked phase
 *   playAtBoundary  start it on the take's next loop boundary — it was
 *                   tape-only until now, and the sample pass still ringing
 *                   ends there (starting now would double it)
 *   handover        tape-only now, but the rig voice is playing: let it finish
 *                   the pass and stop on the boundary, where the sample starts
 */
export function planActions({ decls, prev, infoOf, queuedSigOf = () => undefined }) {
  const out = [];
  for (const name of prev.keys()) if (!decls.has(name)) out.push({ type: 'release', name });
  for (const [name, decl] of decls) {
    const info = infoOf(name);
    if (decl.cycles != null) {
      if (queuedSigOf(name) === decl.sig) continue;                           // already waiting its turn
      if (info && info.capturing && info.capturingSig === decl.sig) continue;  // being recorded right now
      if (!info || !info.hasTake || info.sig !== decl.sig || info.capturing) {
        out.push({ type: 'capture', name, decl });
        continue;
      }
    }
    if (!info || !info.hasTake || info.capturing) continue;
    if (decl.rig) {
      if (!info.playing) {
        const was = prev.get(name);
        out.push({ type: (was && was.tape && !was.rig) ? 'playAtBoundary' : 'play', name });
      }
    } else if (info.playing) out.push({ type: 'handover', name });
  }
  return out;
}

const fmt1 = (v) => (Math.round(v * 10) / 10).toFixed(1);

/** The caption drawn on a ._wave() lane, from looper.code.state(). */
export function stateLabel(st, ref, tape = false) {
  if (!st || st.state === 'none') return typeof ref === 'string' ? `${ref} · no take` : `track ${ref} · none`;
  const who = st.name || `track ${st.index}`;
  switch (st.state) {
    case 'wait':      return `${who} · waiting for strudel`;
    case 'count':     return `${who} · in ${fmt1(st.toInCycles)} cyc`;
    case 'rec':       return st.target > 0 ? `${who} · ● ${fmt1(st.head)} / ${st.target}` : `${who} · ● ${fmt1(st.head)}`;
    case 'finishing': return `${who} · ●`;
    case 'empty':     return `${who} · no take`;
    case 'playing':   return st.muted ? `${who} · muted` : who;
    default:          return tape ? `${who} · tape` : `${who} · stopped`;
  }
}

/** The count-in number shown large on a lane: whole cycles left before the IN
 *  downbeat (3 · 2 · 1), '' outside a count-in. */
export function countInNumber(st) {
  return (st && st.state === 'count' && st.toInCycles > 0) ? String(Math.ceil(st.toInCycles - 1e-6)) : '';
}

/** First rising zero crossing of a time-domain buffer in [0, limit), so
 *  successive scope frames start at the same point of the wave. 0 if none.
 *  `zero` is the buffer's centre value: 128 for byte data, 0 for float. */
export function risingCrossing(buf, limit, zero = 128) {
  for (let i = 1; i < limit; i++) if (buf[i - 1] < zero && buf[i] >= zero) return i;
  return 0;
}

/**
 * The trigger the scopes actually use: among the rising zero crossings in
 * [1, limit), the one whose next `span` samples look most like the trace
 * drawn last frame (`prev`). A rich tone (pedal steel, a driven amp) crosses
 * zero upward more than once per period, so "first crossing" hops between
 * two or three phase alignments from frame to frame; at display rate the eye
 * fuses those into two or three superimposed traces (a screenshot only ever
 * catches one). Matching the previous frame locks onto the same alignment,
 * the way a scope's holdoff does. No `prev` (first frame) → the first
 * crossing. 0 if there is no crossing at all.
 */
export function matchCrossing(buf, limit, span, prev, zero = 0, maxCandidates = 24) {
  if (!prev || prev.length < span) return risingCrossing(buf, limit, zero);
  const stride = Math.max(1, span >> 7);       // ~128 points per comparison
  let best = 0, bestErr = Infinity, seen = 0;
  for (let i = 1; i < limit && seen < maxCandidates; i++) {
    if (!(buf[i - 1] < zero && buf[i] >= zero)) continue;
    seen++;
    let err = 0;
    for (let j = 0; j < span; j += stride) {
      const d = buf[i + j] - prev[j];
      err += d * d;
      if (err >= bestErr) break;
    }
    if (err < bestErr) { bestErr = err; best = i; }
  }
  return best;
}

/**
 * The scope's auto-zoom: a peak follower with an instant attack and a slow
 * release, so the trace fills the strip whether the rig is whispering or
 * loud, without pumping on every note. → the new follower value.
 * @param prev  follower value last frame
 * @param peak  this frame's peak |sample|
 * @param dtSec seconds since last frame
 */
export function followPeak(prev, peak, dtSec, releaseSec = 1.5) {
  const held = prev * Math.exp(-Math.max(0, dtSec) / releaseSec);
  return peak > held ? peak : held;
}
/** Zoom for a follower value: fill the strip, but never more than `max`× —
 *  silence stays a flat line rather than a strip full of noise floor. */
export function scopeZoom(follower, max = 40) {
  return 1 / Math.max(1 / max, Math.min(1, follower > 0 ? follower : 0));
}

/**
 * Where a background rigscope() strip sits, Strudel-scope style: `pos` is the
 * trace's centre line (0 = top of the window, 1 = bottom; default 0.75) and
 * `scale` its reach above and below, as a fraction of the window height
 * (default 0.25). → { pos, scale, top, height } — top/height as fractions.
 */
export function scopeBand(pos, scale) {
  const num = (v, d, lo, hi) => { v = Number(v); return Number.isFinite(v) ? Math.max(lo, Math.min(hi, v)) : d; };
  const p = num(pos, 0.75, 0, 1);
  const k = num(scale, 0.25, 0.02, 0.5);
  return { pos: p, scale: k, top: p - k, height: 2 * k };
}
export const MAX_BG_SCOPES = 8;

/** Named placements for a background rigscope(): corners, edges, centre. */
export const SCOPE_PLACES = ['tl', 'tr', 'bl', 'br', 'top', 'bottom', 'left', 'right', 'center'];
const PLACE_ALIASES = {
  'top-left': 'tl', 'top-right': 'tr', 'bottom-left': 'bl', 'bottom-right': 'br',
  topleft: 'tl', topright: 'tr', bottomleft: 'bl', bottomright: 'br',
  lt: 'tl', rt: 'tr', lb: 'bl', rb: 'br', centre: 'center', middle: 'center', mid: 'center',
};
/** 'br', 'bottom-right', 'BR' … → a SCOPE_PLACES entry, or '' if it isn't one. */
export function normalizePlace(v) {
  if (typeof v !== 'string') return '';
  const k = v.trim().toLowerCase();
  const p = PLACE_ALIASES[k] || k;
  return SCOPE_PLACES.includes(p) ? p : '';
}

/**
 * The box a background rigscope() strip covers, as fractions of the window:
 * { left, top, width, height, pos, scale, place }.
 *
 * With no placement options it is scopeBand() across the full width — the
 * original rigscope(). `place` ('tl' 'tr' 'bl' 'br' 'top' 'bottom' 'left'
 * 'right' 'center') parks a smaller strip instead: `size` is its width
 * (default .3 of the window; edge strips 'top'/'bottom' span the width),
 * `scale` its half-height (default .08 when placed), `margin` the inset from
 * the window edge (default .02). `x` (horizontal centre) and `pos` (vertical
 * centre) override where the place would put it, and either one alone also
 * switches to a placed strip. The box is kept inside the window.
 */
export function scopeRect(o = {}) {
  const num = (v, d, lo, hi) => { v = Number(v); return Number.isFinite(v) ? Math.max(lo, Math.min(hi, v)) : d; };
  const has = (k) => o[k] !== undefined && o[k] !== null && Number.isFinite(Number(o[k]));
  const place = normalizePlace(o.place);
  if (!place && !has('x') && !has('size')) {
    const b = scopeBand(o.pos, o.scale);
    return { ...b, left: 0, width: 1, place: '' };
  }
  const m = num(o.margin, 0.02, 0, 0.2);
  const k = num(o.scale, 0.08, 0.02, 0.5);
  const h = 2 * k;
  const edge = place === 'top' || place === 'bottom';
  const w = edge && !has('size') ? 1 - 2 * m : num(o.size, 0.3, 0.05, 1);
  // Default centres per place (x across, y down), before the overrides.
  let cx = 0.5, cy = 0.5;
  if (place === 'tl' || place === 'bl' || place === 'left')  cx = m + w / 2;
  if (place === 'tr' || place === 'br' || place === 'right') cx = 1 - m - w / 2;
  if (place === 'tl' || place === 'tr' || place === 'top')    cy = m + k;
  if (place === 'bl' || place === 'br' || place === 'bottom') cy = 1 - m - k;
  if (!place && !has('pos')) cy = 0.75;      // x / size alone: .scope()'s default line
  if (has('x'))   cx = num(o.x, cx, 0, 1);
  if (has('pos')) cy = num(o.pos, cy, 0, 1);
  const left = Math.max(0, Math.min(1 - w, cx - w / 2));
  const top  = Math.max(0, Math.min(1 - h, cy - k));
  return { left, top, width: w, height: h, pos: top + k, scale: k, place };
}

// ── install ────────────────────────────────────────────────────────────────

const NOT_RECORDING = { recording: false };

/**
 * @param {object} deps
 *   g            globalThis (Strudel's eval scope lives on it)
 *   looper       the createLooper() handle (needs `.code` + `.getScopeAnalyser`)
 *   defineFn     (name, fn) — install a plain global, no-clobber
 *   defineWidget (name, fn) — registerWidget, no-clobber; fn(id, options, pat)
 * @returns {{ commit, capture }} for the code API
 */
export function installLooperBindings({ g, looper, defineFn, defineWidget }) {
  const code = looper?.code;
  if (!code) return null;

  // ── track() / tape() declarations ──
  let pending = new Map();       // name → decl, declared by the evaluate in progress
  let committed = new Map();     // name → decl, of the last successful evaluate
  const queue = new Map();       // name → decl waiting for the recorder
  const trackOf = new WeakMap(); // pattern returned by track() / tape() → name
  let pumping = false, retryT = null;

  // ── named takes as Strudel sounds ──
  // smp: what's registered. gates: for a tape()d name, the cycle before which
  // its sample must not start a pass — Infinity while its take is still being
  // recorded, then the boundary the bridging rig voice stops on.
  const smp = new Map();         // name or row ('2') → { key, url, sound, ready, loaded }
  const gates = new Map();       // name → cycle
  const wanted = new Set();      // names / rows tape() has asked for this session (worth pre-decoding)
  let syncQueued = false;

  function preload(entry) {
    if (entry.loaded || typeof g.loadBuffer !== 'function') return Promise.resolve();
    entry.loaded = true;
    // Decode now: superdough loads a sample on its first trigger and drops
    // that trigger if the decode outlasts the scheduler's lookahead — which
    // for a loop would mean a whole pass of silence.
    return Promise.resolve(g.loadBuffer(entry.url, g.getAudioContext(), entry.sound, 0)).catch(() => {});
  }
  // Every take is a sound: a named one as loop_<name>, and every one as
  // loop_<row> (its 1-based rig-panel row), so grabbed / panel takes are
  // reachable too. A named take's two sounds share one WAV; a row whose take
  // changes (a delete renumbers the rows) re-points at the new take's WAV.
  function syncSamples() {
    syncQueued = false;
    if (typeof g.samples !== 'function') return;
    const live = new Map();          // ref (name or row) → takeKey
    for (const t of code.list()) {
      if (!t.hasTake) continue;
      if (t.name) live.set(t.name, t.takeKey);
      live.set(String(t.index), t.takeKey);
    }
    const urlOf = new Map();         // takeKey → a WAV already registered for it
    for (const e of smp.values()) urlOf.set(e.key, e.url);
    const fresh = {};                // sound → [url], registered in one samples() call
    const added = [];
    for (const [ref, key] of live) {
      const cur = smp.get(ref);
      if (cur && cur.key === key) continue;
      let url = urlOf.get(key);
      if (!url) {
        const take = code.exportTake(ref);
        if (!take) continue;
        try { url = URL.createObjectURL(new Blob([encodeWav(take.channels, take.sampleRate)], { type: 'audio/wav' })); }
        catch (e) { console.warn(`[qualia] could not register take "${ref}" as a sound:`, e); continue; }
        urlOf.set(key, url);
      }
      const entry = { key, url, sound: soundName(ref), ready: false, loaded: false };
      smp.set(ref, entry);
      fresh[entry.sound] = [url];
      added.push([ref, entry]);
    }
    for (const [ref, e] of smp) {
      if (live.has(ref)) continue;
      smp.delete(ref);
      gates.delete(ref);
      try { g.soundMap?.setKey?.(e.sound, undefined); } catch {}
    }
    // WAVs nothing points at any more (a re-take, a delete). A load in
    // flight has its bytes well within the grace period.
    const used = new Set([...smp.values()].map((e) => e.url));
    for (const url of new Set(urlOf.values())) {
      if (!used.has(url)) setTimeout(() => { try { URL.revokeObjectURL(url); } catch {} }, 15000);
    }
    if (!added.length) return;
    Promise.resolve(g.samples(fresh))
      .then(() => { for (const [ref, e] of added) if (wanted.has(ref)) preload(e); })
      .catch((e) => console.warn('[qualia] could not register looper takes as sounds:', e))
      .finally(() => { for (const [, e] of added) e.ready = true; });
  }
  function queueSync() {
    if (syncQueued) return;
    syncQueued = true;
    setTimeout(syncSamples, 0);
  }
  code.onChange?.(queueSync);
  queueSync();                   // takes restored before Strudel loaded

  const setGate = (name, cycle) => { if (cycle == null || cycle === -Infinity) gates.delete(name); else gates.set(name, cycle); };
  const applyMode = (name, d) => code.setMode(name, { rig: !!d.rig, gain: d.gain, mute: d.mute });

  function pump() {
    if (pumping || !queue.size) return;
    if (code.busy()) {
      // A manual take / grab / another capture holds the recorder — try again.
      if (!retryT) retryT = setTimeout(() => { retryT = null; pump(); }, 500);
      return;
    }
    const [name, d] = queue.entries().next().value;
    queue.delete(name);
    pumping = true;
    code.capture(name, { cycles: d.cycles, snap: d.snap, lead: d.lead, sig: d.sig, handover: !!d.tape && !d.rig })
      .then((r) => {
        if (r && !r.ok && r.reason === 'busy' && !queue.has(name)) { queue.set(name, d); return; }
        // What the code says NOW — it may have been re-evaluated mid-capture.
        const cur = committed.get(name);
        if (!r || !r.ok || !cur) { if (!queue.has(name)) setGate(name, null); return; }
        applyMode(name, cur);
        let at = r.handoverAt;
        if (cur.rig && at != null) { code.play(name); at = null; }          // rig-declared meanwhile: keep the voice
        else if (!cur.rig && at == null) at = code.handover(name);          // tape-only meanwhile: bridge to the boundary
        setGate(name, cur.rig ? null : at);
      })
      .catch((e) => console.warn('[qualia] track() capture failed:', e))
      .finally(() => { pumping = false; pump(); });
  }

  function commit(decls) {
    const actions = planActions({
      decls, prev: committed,
      infoOf: (name) => code.info(name),
      queuedSigOf: (name) => queue.get(name)?.sig,
    });
    committed = new Map(decls);
    for (const [name, d] of decls) applyMode(name, d);      // no-op until the track exists (pump re-applies)
    const acted = new Set();
    for (const a of actions) {
      acted.add(a.name);
      if (a.type === 'release') {
        queue.delete(a.name);
        code.release(a.name);
        code.setMode(a.name, { rig: true, gain: 1, mute: false });   // back to an ordinary rig track
        setGate(a.name, null);
      } else if (a.type === 'play') { code.play(a.name); setGate(a.name, null); }
      else if (a.type === 'playAtBoundary') { code.playAtBoundary(a.name); setGate(a.name, null); }
      else if (a.type === 'handover') setGate(a.name, code.handover(a.name));
      else if (a.type === 'capture') {
        // Same name mid-capture for an older declaration: drop that one first.
        const cap = code.capturing();
        if (cap && cap.name === a.name) code.release(a.name);
        queue.set(a.name, a.decl);
        // The sample waits for the new take (an old one finishes its pass).
        if (a.decl.tape) setGate(a.name, Infinity);
      }
    }
    pump();
  }

  // ── auto-start the rig signal ──
  // Code that reads or records the rig — track(), tape(), ._rigscope(),
  // rigscope() — is pointless while the live signal is stopped (a flat scope,
  // a silent take), so a successful evaluate that calls any of them presses
  // the rig's ▶ for you, same as the header button (which also lifts a fader
  // parked at 0). Only ever STARTS it: a stopped signal is the only state it
  // changes; mute is left alone, and nothing here stops it. The evaluate is a
  // user gesture, so the input capture is allowed to open. Off with
  // qualia.rig.autoplay(false).
  let wantSignal = false;
  let autoSignal = true;
  function ensureSignal() {
    if (!autoSignal || typeof looper.playSignal !== 'function') return;
    try { if (!looper.isSignalOn?.()) looper.playSignal(); }
    catch (err) { console.warn('[qualia] rig signal auto-start failed:', err); }
  }

  // Widget generations. `gen` advances when an evaluate starts and every
  // widget call stamps its entry with it, so after a SUCCESSFUL evaluate the
  // entries still on an older generation belong to lines that are gone and
  // can be disposed. (Being detached from the document proves nothing:
  // CodeMirror only keeps the lines in view in the DOM, and hands the same
  // element back when a widget scrolls into view again.)
  let gen = 0;
  const waves = new Map();       // widget id → { el, cfg, sig, lanes: [{ ref, renderer, live }], gen }
  const scopes = new Map();      // widget id → { canvas, g2d, cfg, raf, timer, buf, gen }
  let waveTimer = null;
  function pruneWidgets() {
    for (const [id, w] of waves) {
      if (w.gen === gen) continue;
      for (const l of w.lanes) l.renderer.dispose();
      waves.delete(id);
    }
    for (const [id, sc] of scopes) {
      if (sc.gen === gen) continue;
      if (sc.raf) cancelAnimationFrame(sc.raf);
      if (sc.timer) clearTimeout(sc.timer);
      sc.raf = 0; sc.timer = null; sc.dead = true;
      scopes.delete(id);
    }
    if (!waves.size && waveTimer) { clearInterval(waveTimer); waveTimer = null; }
  }

  // strudel-hydra's wrapped evaluate brackets every evaluate with two window
  // events: `qualia:strudel-evaluate` before the code runs, and
  // `qualia:strudel-evaluated` ({ ok }) once Strudel has finished with it —
  // after the new pattern is set on success. (Not Strudel's own "[eval] code
  // updated" log: that is debounced, and a dropped one here would leave a
  // loop running that the code no longer declares.)
  if (typeof globalThis.addEventListener === 'function') {
    // Anything declared outside an evaluate (the console) doesn't leak into
    // the next one.
    globalThis.addEventListener('qualia:strudel-evaluate', () => { pending = new Map(); gen++; wantSignal = false; });
    globalThis.addEventListener('qualia:strudel-evaluated', (e) => {
      const decls = pending;
      pending = new Map();
      const want = wantSignal;
      wantSignal = false;
      if (!e.detail?.ok) return;
      if (want) ensureSignal();
      try { commit(decls); } catch (err) { console.warn('[qualia] track() commit failed:', err); }
      try { pruneWidgets(); } catch {}
    });
  }

  // Which track a pattern belongs to, for ._wave(). The pattern track() /
  // tape() returned is remembered directly, but a chained call —
  // tape('a', 4).gain(1).pan("<0 1>")._wave() — hands the widget a NEW
  // pattern wrapped around it. So both are built on a query function that,
  // while a probe is open, reports its name: querying whatever pattern the
  // widget was given reaches it through any chain of transforms, whether or
  // not it has anything to play yet.
  let probe = null;
  const named = (name, inner) => {
    const pat = new g.Pattern((state) => {
      if (probe) { probe.push(name); return []; }   // a lookup, not playback: no haps, no side effects
      return inner(state);
    });
    trackOf.set(pat, name);
    return pat;
  };

  const noop = () => {};
  defineFn('track', (name, cycles, opts) => {
    const d = normalizeDecl(name, cycles, opts);
    if (d.error) { console.warn(`[qualia] ${d.error}`); return g.silence; }
    pending.set(d.name, mergeDecl(pending.get(d.name), d, 'rig'));
    wantSignal = true;
    // A silent lane, so track() sits in a stack() and takes widgets.
    const lane = g.pure(d.name).onTrigger(noop, true);
    return named(d.name, (state) => lane.query(state));
  });

  // tape(name, cycles?) — the take as a SOUNDING Strudel pattern.
  // s(loop_<name>).loopAt(length), shifted to the cycles the take was recorded
  // on, built at query time: the take (and so its length and anchor) can
  // arrive, or be re-recorded, long after the pattern was evaluated.
  defineFn('tape', (name, cycles, opts) => {
    const row = rowRef(name);
    if (row) return tapeRow(row);
    const d = normalizeDecl(name, cycles, opts);
    if (d.error) { console.warn(`[qualia] ${d.error.replace(/^track\(/, 'tape(')}`); return g.silence; }
    pending.set(d.name, mergeDecl(pending.get(d.name), d, 'tape'));
    wantSignal = true;
    wanted.add(d.name);
    const have = smp.get(d.name);
    if (have) preload(have);
    let inner = null, innerKey = '';
    return named(d.name, (state) => {
      const e = smp.get(d.name);
      if (!e || !e.ready) return [];
      const t = code.info(d.name);
      if (!t || !t.hasTake || !(t.cycles > 0)) return [];
      const off = tapeOffset(t.anchorCycle, t.cycles);
      const key = `${e.sound}:${t.cycles}:${off}`;
      if (key !== innerKey) {
        innerKey = key;
        inner = g.s(e.sound).loopAt(t.cycles);
        if (off) inner = inner.late(off);
      }
      let haps = inner.query(state);
      const gate = gates.get(d.name);
      if (gate !== undefined) {
        const from = state.span.begin.valueOf();
        if (gate === Infinity) haps = [];                                 // its take is still being recorded
        else if (from < gate - t.cycles - 1) gates.delete(d.name);       // the cycle counter restarted: stale
        else {
          haps = haps.filter((h) => h.whole && h.whole.begin.valueOf() >= gate - 1e-6);
          if (from > gate + t.cycles) gates.delete(d.name);              // long past it
        }
      }
      return haps;
    });
  });
  // tape(2) — the take on rig-panel row 2 (grabbed, or recorded in the panel)
  // as a sample. A reference, not a declaration: it never records, and it
  // leaves the row's rig voice alone (panel takes are the performer's), so
  // mute the row in the panel to hear only the tape — or name it
  // (qualia.looper.name(2, 'riff')) and use tape('riff'), which hands over
  // from the rig voice like any declared take. Length and phase come from
  // the take; rows renumber when one above is deleted.
  function tapeRow(row) {
    wanted.add(row);
    const have = smp.get(row);
    if (have && have.ready) preload(have);
    let inner = null, innerKey = '';
    return named(row, (state) => {
      const e = smp.get(row);
      if (!e || !e.ready) return [];
      const t = code.info(row);
      if (!t || !t.hasTake || !(t.cycles > 0)) return [];
      const off = tapeOffset(t.anchorCycle, t.cycles);
      const key = `${e.sound}:${t.cycles}:${off}`;
      if (key !== innerKey) {
        innerKey = key;
        inner = g.s(e.sound).loopAt(t.cycles);
        if (off) inner = inner.late(off);
      }
      return inner.query(state);
    });
  }
  // Is Strudel (rather than the rig voice) playing this take right now?
  function tapeLive(name, pos) {
    const d = committed.get(name);
    if (!d || !d.tape || !smp.get(name)?.ready) return false;
    const gate = gates.get(name);
    return gate === undefined || (Number.isFinite(pos) && pos >= gate);
  }

  function trackNameOf(pat) {
    const direct = trackOf.get(pat);
    if (direct) return direct;
    const seen = probe = [];
    try { pat.queryArc(0, 1); } catch {} finally { probe = null; }
    // One track under the chain → that one. None (a plain pattern), or
    // several (a stack of tracks) → the widget shows every looper track.
    const names = [...new Set(seen)];
    return names.length === 1 ? names[0] : null;
  }

  // ── widgets ──
  const sizeOf = (o) => ({
    width:  Math.max(40, Math.round(Number(o.width)  || 500)),
    height: Math.max(16, Math.round(Number(o.height) || 60)),
  });
  const shown = (el) => el.isConnected && el.offsetParent !== null;
  const clampNum = (v, d, lo, hi) => { v = Number(v); return Number.isFinite(v) ? Math.max(lo, Math.min(hi, v)) : d; };
  // A `color` option → a CSS colour string, or null for "the theme's".
  const cssColor = (v) => { v = unpattern(v); return (typeof v === 'string' && v.trim()) ? v.trim() : null; };
  // What _rigscope() and rigscope() share. `gain` is a plain multiplier on the
  // trace (the inline widget's `scale`); the background one leaves it at 1 —
  // there `scale` is the strip's size.
  const scopeConfig = (o, { thickness, gain }) => {
    const src = unpattern(o.source);
    return {
      source: (src === 'in' || src === 'loops') ? src : 'out',
      pixelRatio: Math.max(1, Math.min(2, Number(o.pixelRatio) || globalThis.devicePixelRatio || 1)),
      color: cssColor(o.color),
      thickness: clampNum(o.thickness, thickness, 0.5, 12),
      gain,
      smear: clampNum(o.smear, 0, 0, 0.98),
      // true (default) → lock to last frame's alignment (matchCrossing);
      // 'first' → the plain first rising crossing; false → free-running.
      align: o.align === undefined ? true : (unpattern(o.align) === 'first' ? 'first' : !!o.align),
      auto: o.auto === undefined ? true : !!o.auto,
    };
  };

  // ._wave() — one lane per track: the take's peaks with a sweeping playhead,
  // the live peaks while it records, and a caption with the count-in.

  function waveRefs(w) {
    if (w.cfg.ref != null) return [w.cfg.ref];
    const all = code.list().map((t) => t.index);   // every track with a take (or a name)
    return all.length ? all : [null];
  }
  function layoutWave(w) {
    const refs = waveRefs(w);
    const sig = `${refs.join('|')}@${w.cfg.width}x${w.cfg.height}`;
    if (sig === w.sig) return;
    w.sig = sig;
    for (const l of w.lanes) l.renderer.dispose();
    w.lanes = [];
    w.el.replaceChildren();
    w.el.style.width = `${w.cfg.width}px`;
    w.el.style.height = `${w.cfg.height}px`;
    const laneH = Math.max(12, Math.floor(w.cfg.height / refs.length));
    for (const ref of refs) {
      const canvas = document.createElement('canvas');
      canvas.style.cssText = `display:block;width:${w.cfg.width}px;height:${laneH}px`;
      w.el.append(canvas);
      // Captions change a few times a second at most; cache them so a 60 fps
      // lane isn't rebuilding a string and a state object every frame.
      const label = { text: '', big: '' };
      let labelAt = 0;
      // Tape mode has no rig voice to read a playhead from: derive the loop
      // position from Strudel's clock (refreshed with the caption).
      let tape = null;               // { anchor, cycles } while Strudel is playing this take
      const renderer = createLooperRenderer({
        canvas,
        getView: () => {
          if (ref == null) return null;
          const v = code.view(ref);
          if (v && v.playhead01 == null && tape) {
            const clk = code.clock();
            if (clk) v.playhead01 = tapeOffset(clk.pos - tape.anchor, tape.cycles) / tape.cycles;
          }
          return v;
        },
        getRecordView: () => (ref == null ? NOT_RECORDING : code.recordView(ref)),
        getLabel: () => {
          if (ref == null) return '';
          const now = performance.now();
          if (now - labelAt > 100) {
            labelAt = now;
            const st = code.state(ref);
            const isTape = typeof ref === 'string' && st.state === 'stopped' && tapeLive(ref, code.clock()?.pos);
            tape = isTape ? { anchor: st.anchorCycle || 0, cycles: st.cycles || 1 } : null;
            label.text = stateLabel(st, ref, isTape);
            label.big = countInNumber(st);
          }
          return label;
        },
        emptyText: () => (ref == null ? 'no loops yet — track(\'a\', 4) or ● in the rig' : ''),
        normalize: true,           // zoom each take to fill its lane (it's a thin strip)
        getColor: () => w.cfg.color,   // null → the theme's lane colours
      });
      w.lanes.push({ ref, renderer, live: false });
    }
  }
  // 4 Hz housekeeping: follow the track list, and run a lane's rAF loop only
  // while it's on screen with something moving in it.
  function tickWaves() {
    for (const w of waves.values()) {
      const visible = shown(w.el);
      if (visible) layoutWave(w);
      for (const l of w.lanes) {
        const st = (visible && l.ref != null) ? code.state(l.ref) : null;
        const moving = !!st && (st.state === 'playing' || st.state === 'count' || st.state === 'rec' || st.state === 'finishing'
          || (st.state === 'stopped' && typeof l.ref === 'string' && tapeLive(l.ref, code.clock()?.pos)));
        if (moving) { if (!l.live) { l.renderer.start(); l.live = true; } }
        else if (l.live || visible) { l.renderer.stop(); l.live = false; }   // stop() repaints once: captions stay current
      }
    }
  }

  defineWidget('_wave', (id, options, pat) => {
    if (typeof id !== 'string') return pat;   // called without the editor's transpiler: no widget slot
    const o = (options && typeof options === 'object') ? options : {};
    let ref = o.track !== undefined ? unpattern(o.track) : trackNameOf(pat);
    if (typeof ref !== 'string' && typeof ref !== 'number') ref = null;
    let w = waves.get(id);
    if (!w) {
      const el = document.createElement('div');
      el.className = 'qualia-wave-widget';
      el.style.cssText = 'display:block;overflow:hidden;line-height:0';
      w = { el, cfg: null, sig: '', lanes: [], gen };
      waves.set(id, w);
    }
    w.cfg = { ref, color: cssColor(o.color), ...sizeOf(o) };
    w.gen = gen;
    layoutWave(w);
    for (const l of w.lanes) if (!l.live) l.renderer.paintOnce();   // a new colour on a stopped lane
    g.setWidget(id, w.el);
    if (!waveTimer) waveTimer = setInterval(tickWaves, 250);
    return pat;
  });

  // ._rigscope() — a live oscilloscope of the rig: 'out' (default — live
  // signal + loops, what reaches the speakers), 'in' (the raw input) or
  // 'loops' (the loop bus alone).
  function drawScope(sc) {
    const { canvas, g2d, cfg } = sc;
    const W = canvas.width, H = canvas.height, mid = H / 2;
    if (cfg.smear > 0) {
      // Fade the previous frames instead of clearing: a phosphor trail.
      g2d.globalCompositeOperation = 'destination-out';
      g2d.fillStyle = `rgba(0,0,0,${1 - cfg.smear})`;
      g2d.fillRect(0, 0, W, H);
      g2d.globalCompositeOperation = 'source-over';
    } else g2d.clearRect(0, 0, W, H);
    g2d.lineWidth = 1;
    const an = looper.getScopeAnalyser?.(cfg.source);
    if (!an) { idleTrace(g2d, W, mid); return; }
    const n = an.fftSize;
    // Float data: at 8 bits a quiet signal is a handful of steps, which the
    // auto-zoom would turn into a staircase.
    if (!sc.buf || sc.buf.length !== n) sc.buf = new Float32Array(n);
    const buf = sc.buf;
    an.getFloatTimeDomainData(buf);
    // Draw half the window, starting on a rising crossing found in the other
    // half, so a steady note stands still.
    const span = n >> 1;
    const from = cfg.align === 'first' ? risingCrossing(buf, n - span, 0)
      : cfg.align ? matchCrossing(buf, n - span, span, sc.prev, 0) : 0;
    if (cfg.align) {
      if (!sc.prev || sc.prev.length !== span) sc.prev = new Float32Array(span);
      sc.prev.set(buf.subarray(from, from + span));
    }
    let peak = 0;
    for (let i = 0; i < span; i++) { const v = buf[from + i]; const a = v < 0 ? -v : v; if (a > peak) peak = a; }
    // Auto-zoom (cfg.auto, on by default): instrument level sits far below
    // full scale, which at true scale is a near-flat line in a thin strip.
    const now = performance.now();
    sc.follow = followPeak(sc.follow || 0, peak, sc.lastT ? (now - sc.lastT) / 1000 : 0);
    sc.lastT = now;
    const k = mid * 0.9 * cfg.gain * (cfg.auto ? scopeZoom(sc.follow) : 1);
    g2d.beginPath();
    for (let i = 0; i < span; i++) {
      const x = (i / (span - 1)) * W;
      let y = mid - buf[from + i] * k;
      if (y < 0) y = 0; else if (y > H) y = H;
      if (i === 0) g2d.moveTo(x, y); else g2d.lineTo(x, y);
    }
    g2d.lineWidth = cfg.thickness * cfg.pixelRatio;
    // The theme's colour for this source unless the code named one; read per
    // frame (cached), so a theme switch recolours a running scope.
    const C = rigColors();
    g2d.strokeStyle = peak > 0.985 ? C.clip : (cfg.color || C[cfg.source]);
    g2d.stroke();
  }
  function runScope(sc) {
    if (sc.raf || sc.timer) return;
    const loop = () => {
      sc.raf = 0; sc.timer = null;
      if (sc.dead) return;
      if (shown(sc.canvas)) {
        try { drawScope(sc); } catch {}
        sc.raf = requestAnimationFrame(loop);
      } else {
        sc.timer = setTimeout(loop, 400);   // scrolled out of view / panel hidden: idle until it's back
      }
    };
    sc.raf = requestAnimationFrame(loop);
  }

  defineWidget('_rigscope', (id, options, pat) => {
    if (typeof id !== 'string') return pat;
    const o = (options && typeof options === 'object') ? options : {};
    const { width, height } = sizeOf(o);
    let sc = scopes.get(id);
    if (!sc) {
      const canvas = document.createElement('canvas');
      canvas.className = 'qualia-rigscope-widget';
      sc = { canvas, g2d: canvas.getContext('2d'), cfg: null, raf: 0, timer: null, buf: null, follow: 0, lastT: 0, gen, dead: false };
      scopes.set(id, sc);
    }
    sc.cfg = scopeConfig(o, { thickness: 2, gain: clampNum(o.scale, 1, 0.05, 20) });
    wantSignal = true;
    const { pixelRatio } = sc.cfg;
    const cw = Math.round(width * pixelRatio), ch = Math.round(height * pixelRatio);
    if (sc.canvas.width !== cw || sc.canvas.height !== ch) { sc.canvas.width = cw; sc.canvas.height = ch; }
    sc.canvas.style.cssText = `display:block;width:${width}px;height:${height}px`;
    sc.gen = gen;
    g.setWidget(id, sc.canvas);
    runScope(sc);
    return pat;
  });

  // ── rigscope() — the rig's signal across the stage ──
  // Strudel's .scope() for the rig: same options (pos, scale, thickness,
  // smear, align, color) plus `source` and `auto`. Declared per evaluate like
  // track(); each strip is a fixed canvas covering just its band of the
  // window, inserted right after #test-canvas — over the visuals, under the
  // pose/crawler canvas, the windows and the code.
  const bg = [];                 // live strips: { canvas, g2d, cfg, band, buf, follow, lastT }
  let bgPending = [];            // declared by the evaluate in progress: { cfg, band }
  let bgRaf = 0, bgPollAt = 0, bgSeenClock = false, bgSilent = 0;

  function placeBg(sc) {
    const { canvas, band, cfg } = sc;
    canvas.style.top = `${band.top * 100}%`;
    canvas.style.height = `${band.height * 100}%`;
    canvas.style.left = `${band.left * 100}%`;
    canvas.style.width = `${band.width * 100}%`;
    canvas._band = band;         // the crawler reads this to map the strip onto its grid (overlay.js)
    const w = Math.max(1, Math.round((globalThis.innerWidth || 1) * band.width * cfg.pixelRatio));
    const h = Math.max(1, Math.round((globalThis.innerHeight || 1) * band.height * cfg.pixelRatio));
    if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
  }
  function setBg(list) {
    while (bg.length > list.length) bg.pop().canvas.remove();
    for (let i = 0; i < list.length; i++) {
      let sc = bg[i];
      if (!sc) {
        const canvas = document.createElement('canvas');
        canvas.className = 'qualia-rigscope-bg';
        canvas.style.cssText = 'position:fixed;left:0;width:100%;display:block;pointer-events:none;z-index:5;background:transparent';   // left/width/top/height: placeBg
        // After the previous strip (later calls paint over earlier ones),
        // the first one right after Strudel's canvas.
        const prev = i > 0 ? bg[i - 1].canvas : document.getElementById('test-canvas');
        if (prev) prev.after(canvas); else document.body.prepend(canvas);
        sc = bg[i] = { canvas, g2d: canvas.getContext('2d'), cfg: null, band: null, buf: null, follow: 0, lastT: 0 };
      }
      sc.cfg = list[i].cfg;
      sc.band = list[i].band;
      placeBg(sc);
    }
    if (bg.length) {
      bgSeenClock = false; bgSilent = 0; bgPollAt = 0;
      if (!bgRaf) bgRaf = requestAnimationFrame(bgLoop);
    } else if (bgRaf) { cancelAnimationFrame(bgRaf); bgRaf = 0; }
  }
  function bgLoop() {
    bgRaf = 0;
    if (!bg.length) return;
    // Like .scope(), the strips belong to the running pattern: once Strudel
    // has been seen playing and then stops, they clear. (Two polls in a row,
    // so the gap while an evaluate swaps patterns doesn't count.)
    const now = performance.now();
    if (now - bgPollAt > 250) {
      bgPollAt = now;
      if (code.clock()) { bgSeenClock = true; bgSilent = 0; }
      else if (bgSeenClock && ++bgSilent >= 2) { setBg([]); return; }
    }
    for (let i = 0; i < bg.length; i++) { try { drawScope(bg[i]); } catch {} }
    bgRaf = requestAnimationFrame(bgLoop);
  }
  if (typeof globalThis.addEventListener === 'function') {
    globalThis.addEventListener('resize', () => { for (const sc of bg) placeBg(sc); });
    globalThis.addEventListener('qualia:strudel-evaluate', () => { bgPending = []; });
    globalThis.addEventListener('qualia:strudel-evaluated', (e) => {
      const list = bgPending;
      bgPending = [];
      if (!e.detail?.ok) return;           // a failed evaluate leaves the stage as it was
      try { setBg(list); } catch (err) { console.warn('[qualia] rigscope() failed:', err); }
    });
  }
  // rigscope(opts), rigscope('br'), rigscope('br', opts) — a bare place
  // string is shorthand for { place }. ("br" in double quotes reaches us as
  // a mini-notation Pattern; unpattern() reads it back.)
  function bgOptions(a, b) {
    const obj = (v) => (v && typeof v === 'object' && typeof v.queryArc !== 'function') ? v : null;
    const lead = unpattern(a);
    if (typeof lead === 'string') return { ...(obj(b) || {}), place: lead };
    return obj(a) || {};
  }
  function declareBg(a, b) {
    if (bgPending.length >= MAX_BG_SCOPES) return;
    const o = bgOptions(a, b);
    const place = unpattern(o.place);
    if (place !== undefined && !normalizePlace(place)) {
      console.warn(`[qualia] rigscope(): unknown place ${JSON.stringify(place)} — use one of ${SCOPE_PLACES.join(' ')}`);
    }
    bgPending.push({
      cfg: scopeConfig(o, { thickness: 3, gain: 1 }),
      band: scopeRect({
        place, pos: unpattern(o.pos), scale: unpattern(o.scale),
        x: unpattern(o.x), size: unpattern(o.size), margin: unpattern(o.margin),
      }),
    });
    wantSignal = true;
  }
  // As its own line — rigscope() — or chained like .scope(): s("bd*4").rigscope().
  defineFn('rigscope', (a, b) => { declareBg(a, b); return g.silence; });
  const proto = g.Pattern?.prototype;
  if (proto && (!proto.rigscope || proto.rigscope.__qualiaBinding)) {
    proto.rigscope = function (a, b) { declareBg(a, b); return this; };
    proto.rigscope.__qualiaBinding = true;
  } else if (proto) {
    console.warn('[qualia] strudel binding ".rigscope()" skipped — Pattern.rigscope already defined');
  }

  return {
    /** Auto-start the rig signal when code reads/records it (default on). */
    getAutoSignal: () => autoSignal,
    setAutoSignal: (on) => { autoSignal = !!on; },
    /** Names declared by the last successful evaluate. */
    declared: () => [...committed.keys()],
    /** Delete every named track the current code doesn't declare (and that
     *  isn't waiting to be recorded). → the names removed. */
    prune: () => {
      const cap = code.capturing();
      const gone = [];
      for (const t of code.list()) {
        if (!t.name || committed.has(t.name) || queue.has(t.name) || (cap && cap.name === t.name)) continue;
        if (code.clear(t.name)) gone.push(t.name);
      }
      return gone;
    },
    /** Name a track by row (qualia.looper.name(2, 'riff')) so its take is
     *  tape('riff') / s("loop_riff") / track('riff'); null or '' removes the
     *  name (the take stays, as an ordinary panel track). → true on success. */
    name: (ref, name) => {
      const row = rowRef(ref);
      const target = row || unpattern(ref);
      name = unpattern(name);
      if (typeof name === 'string') name = name.trim();
      if (name === null || name === undefined || name === '') {
        const t = code.info(target);
        if (!t) { console.warn(`[qualia] looper.name(): no track ${JSON.stringify(ref)}`); return false; }
        if (t.name && committed.has(t.name)) console.warn(`[qualia] looper.name(): '${t.name}' is still declared by the code — the next evaluate will record a new take under that name`);
        code.setMode(target, { rig: true, gain: 1, mute: false });   // back to an ordinary rig track
        return !!code.rename(target, null);
      }
      if (!isTrackName(name)) {
        console.warn(`[qualia] looper.name(): the name must be a word like 'riff' (letters, digits, _ or -, not starting with a digit) — got ${JSON.stringify(name)}`);
        return false;
      }
      const t = code.info(target);
      if (!t) { console.warn(`[qualia] looper.name(): no track ${JSON.stringify(ref)}`); return false; }
      const owner = code.info(name);
      if (owner && owner.name === name && owner.index !== t.index) {
        console.warn(`[qualia] looper.name(): track ${owner.index} is already called '${name}'`);
        return false;
      }
      const ok = !!code.rename(target, name);
      if (!ok) console.warn(`[qualia] looper.name(): couldn't name track ${t.index} (is it being recorded?)`);
      return ok;
    },
    /** Imperative capture (qualia.looper.capture): same queue as track(). */
    capture: (name, cycles, opts) => {
      const d = normalizeDecl(name, cycles, opts);
      if (d.error || d.cycles == null) { console.warn(`[qualia] ${d.error || 'looper.capture(name, cycles): cycles is required'}`); return false; }
      const cap = code.capturing();
      if (cap && cap.name === d.name) code.release(d.name);
      queue.set(d.name, d);
      pump();
      return true;
    },
  };
}
