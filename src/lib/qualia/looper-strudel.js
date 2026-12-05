// Strudel-facing looper bindings: `track()` plus the inline `._wave()` and
// `._rigscope()` widgets.
//
//   stack(
//     s("bd*4, ~ sd"),
//     track('a', 4)._wave(viz()),     // no take yet → capture 4 cycles, then loop it
//   )
//   s("hh*8")._rigscope(viz.thin())   // live scope of the rig output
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
// The rig runs in its own AudioContext, so Strudel's stock _scope/_pianoroll
// can't see it; the two widgets here draw from the looper's own takes and
// analysers. They register through the same registerWidget() hook Strudel's
// widgets use, so the transpiler places them under the line like any other.
//
// The declaration logic at the top is pure (no DOM, no audio) and exercised
// by scripts/check-qualia-looper-strudel.mjs.

import { createLooperRenderer } from './looper-render.js';
import { idleTrace } from './scope-draw.js';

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
const clampInt = (v, lo, hi) => Math.max(lo, Math.min(hi, Math.round(v)));

/**
 * Validate one track() call.
 * @returns {{ name, cycles, snap, lead, take, sig } | { error: string }}
 *   cycles is null for a bare track('a') (a reference: play it if it exists).
 *   `sig` identifies the take the declaration asks for — a take captured for a
 *   different sig is re-recorded.
 */
export function normalizeDecl(name, cycles, opts) {
  name = unpattern(name);
  cycles = unpattern(cycles);
  if (typeof name !== 'string' || !NAME_RE.test(name.trim())) {
    return { error: `track(): the name must be a word like 'a' or 'verse' (letters, digits, _ or -, not starting with a digit) — got ${JSON.stringify(name)}` };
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
  return { name, cycles: n, snap, lead, take, sig: n == null ? null : `${n}:${take}` };
}

/**
 * What to do to bring the looper in line with one successful evaluate.
 * @param decls  Map<name, decl> declared by this evaluate
 * @param prev   Set<name> declared by the previous successful evaluate
 * @param infoOf (name) => looper.code.info(name) — null when no such track
 * @param queuedSigOf (name) => sig of a capture already waiting for the recorder
 * @returns [{ type: 'release'|'capture'|'play', name, decl? }]
 */
export function planActions({ decls, prev, infoOf, queuedSigOf = () => undefined }) {
  const out = [];
  for (const name of prev) if (!decls.has(name)) out.push({ type: 'release', name });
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
    if (info && info.hasTake && !info.playing && !info.capturing) out.push({ type: 'play', name });
  }
  return out;
}

const fmt1 = (v) => (Math.round(v * 10) / 10).toFixed(1);

/** The caption drawn on a ._wave() lane, from looper.code.state(). */
export function stateLabel(st, ref) {
  if (!st || st.state === 'none') return typeof ref === 'string' ? `${ref} · no take` : `track ${ref} · none`;
  const who = st.name || `track ${st.index}`;
  switch (st.state) {
    case 'wait':      return `${who} · waiting for strudel`;
    case 'count':     return `${who} · in ${fmt1(st.toInCycles)} cyc`;
    case 'rec':       return st.target > 0 ? `${who} · ● ${fmt1(st.head)} / ${st.target}` : `${who} · ● ${fmt1(st.head)}`;
    case 'finishing': return `${who} · ●`;
    case 'empty':     return `${who} · no take`;
    case 'playing':   return st.muted ? `${who} · muted` : who;
    default:          return `${who} · stopped`;
  }
}

/** The count-in number shown large on a lane: whole cycles left before the IN
 *  downbeat (3 · 2 · 1), '' outside a count-in. */
export function countInNumber(st) {
  return (st && st.state === 'count' && st.toInCycles > 0) ? String(Math.ceil(st.toInCycles - 1e-6)) : '';
}

/** First rising zero crossing of a byte time-domain buffer in [0, limit), so
 *  successive scope frames start at the same point of the wave. 0 if none. */
export function risingCrossing(buf, limit) {
  for (let i = 1; i < limit; i++) if (buf[i - 1] < 128 && buf[i] >= 128) return i;
  return 0;
}

// ── install ────────────────────────────────────────────────────────────────

const SCOPE_COLORS = {
  out:   'rgba(167,139,250,0.92)',   // violet — the rig panel's OUT scope
  in:    'rgba(34,211,238,0.9)',     // cyan — the rig panel's IN scope
  loops: 'rgba(244,114,182,0.9)',
};
const CLIP_COLOR = 'rgba(244,114,182,0.95)';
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

  // ── track() declarations ──
  let pending = new Map();       // declared by the evaluate in progress
  let committed = new Set();     // declared by the last successful evaluate
  const queue = new Map();       // name → decl waiting for the recorder
  const trackOf = new WeakMap(); // pattern returned by track() → name
  let pumping = false, retryT = null;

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
    code.capture(name, { cycles: d.cycles, snap: d.snap, lead: d.lead, sig: d.sig })
      .then((r) => { if (r && !r.ok && r.reason === 'busy' && !queue.has(name)) queue.set(name, d); })
      .catch((e) => console.warn('[qualia] track() capture failed:', e))
      .finally(() => { pumping = false; pump(); });
  }

  function commit(decls) {
    const actions = planActions({
      decls, prev: committed,
      infoOf: (name) => code.info(name),
      queuedSigOf: (name) => queue.get(name)?.sig,
    });
    committed = new Set(decls.keys());
    for (const a of actions) {
      if (a.type === 'release') { queue.delete(a.name); code.release(a.name); }
      else if (a.type === 'play') code.play(a.name);
      else if (a.type === 'capture') {
        // Same name mid-capture for an older declaration: drop that one first.
        const cap = code.capturing();
        if (cap && cap.name === a.name) code.release(a.name);
        queue.set(a.name, a.decl);
      }
    }
    pump();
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
    globalThis.addEventListener('qualia:strudel-evaluate', () => { pending = new Map(); gen++; });
    globalThis.addEventListener('qualia:strudel-evaluated', (e) => {
      const decls = pending;
      pending = new Map();
      if (!e.detail?.ok) return;
      try { commit(decls); } catch (err) { console.warn('[qualia] track() commit failed:', err); }
      try { pruneWidgets(); } catch {}
    });
  }

  const noop = () => {};
  defineFn('track', (name, cycles, opts) => {
    const d = normalizeDecl(name, cycles, opts);
    if (d.error) { console.warn(`[qualia] ${d.error}`); return g.silence; }
    pending.set(d.name, d);
    // A silent lane, so track() sits in a stack() and takes widgets. The name
    // rides in the hap context, which survives chained transforms.
    let pat = g.pure(d.name).onTrigger(noop, true);
    try { pat = pat.withContext((c) => ({ ...c, qtrack: d.name })); } catch {}
    trackOf.set(pat, d.name);
    return pat;
  });

  function trackNameOf(pat) {
    const direct = trackOf.get(pat);
    if (direct) return direct;
    try {
      for (const hap of pat.queryArc(0, 1)) if (hap.context?.qtrack) return hap.context.qtrack;
    } catch {}
    return null;
  }

  // ── widgets ──
  const sizeOf = (o) => ({
    width:  Math.max(40, Math.round(Number(o.width)  || 500)),
    height: Math.max(16, Math.round(Number(o.height) || 60)),
  });
  const shown = (el) => el.isConnected && el.offsetParent !== null;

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
      const renderer = createLooperRenderer({
        canvas,
        getView: () => (ref == null ? null : code.view(ref)),
        getRecordView: () => (ref == null ? NOT_RECORDING : code.recordView(ref)),
        getLabel: () => {
          if (ref == null) return '';
          const now = performance.now();
          if (now - labelAt > 100) {
            labelAt = now;
            const st = code.state(ref);
            label.text = stateLabel(st, ref);
            label.big = countInNumber(st);
          }
          return label;
        },
        emptyText: () => (ref == null ? 'no loops yet — track(\'a\', 4) or ● in the rig' : ''),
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
        const moving = !!st && (st.state === 'playing' || st.state === 'count' || st.state === 'rec' || st.state === 'finishing');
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
    w.cfg = { ref, ...sizeOf(o) };
    w.gen = gen;
    layoutWave(w);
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
    if (!sc.buf || sc.buf.length !== n) sc.buf = new Uint8Array(n);
    const buf = sc.buf;
    an.getByteTimeDomainData(buf);
    // Draw half the window, starting on a rising crossing found in the other
    // half, so a steady note stands still.
    const span = n >> 1;
    const from = cfg.align ? risingCrossing(buf, n - span) : 0;
    const k = mid * 0.92 * cfg.scale;
    let peak = 0;
    g2d.beginPath();
    for (let i = 0; i < span; i++) {
      const v = (buf[from + i] - 128) / 128;
      const a = v < 0 ? -v : v; if (a > peak) peak = a;
      const x = (i / (span - 1)) * W;
      let y = mid - v * k;
      if (y < 0) y = 0; else if (y > H) y = H;
      if (i === 0) g2d.moveTo(x, y); else g2d.lineTo(x, y);
    }
    g2d.lineWidth = cfg.thickness * cfg.pixelRatio;
    g2d.strokeStyle = peak > 0.985 ? CLIP_COLOR : cfg.color;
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
    const src = unpattern(o.source);
    const source = (src === 'in' || src === 'loops') ? src : 'out';
    const { width, height } = sizeOf(o);
    const pixelRatio = Math.max(1, Math.min(2, Number(o.pixelRatio) || globalThis.devicePixelRatio || 1));
    const num = (v, d, lo, hi) => { v = Number(v); return Number.isFinite(v) ? Math.max(lo, Math.min(hi, v)) : d; };
    let sc = scopes.get(id);
    if (!sc) {
      const canvas = document.createElement('canvas');
      canvas.className = 'qualia-rigscope-widget';
      sc = { canvas, g2d: canvas.getContext('2d'), cfg: null, raf: 0, timer: null, buf: null, gen, dead: false };
      scopes.set(id, sc);
    }
    const color = unpattern(o.color);
    sc.cfg = {
      source, pixelRatio,
      color: (typeof color === 'string' && color) ? color : SCOPE_COLORS[source],
      thickness: num(o.thickness, 2, 0.5, 12),
      scale: num(o.scale, 1, 0.05, 20),
      smear: num(o.smear, 0, 0, 0.98),
      align: o.align === undefined ? true : !!o.align,
    };
    const cw = Math.round(width * pixelRatio), ch = Math.round(height * pixelRatio);
    if (sc.canvas.width !== cw || sc.canvas.height !== ch) { sc.canvas.width = cw; sc.canvas.height = ch; }
    sc.canvas.style.cssText = `display:block;width:${width}px;height:${height}px`;
    sc.gen = gen;
    g.setWidget(id, sc.canvas);
    runScope(sc);
    return pat;
  });

  return {
    /** Names declared by the last successful evaluate. */
    declared: () => [...committed],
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
