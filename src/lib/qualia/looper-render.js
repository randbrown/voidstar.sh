// Looper waveform renderer — Reaper-style "take in lanes".
//
// The loop region is drawn as min/max peaks wrapped into horizontal lanes,
// where each lane is `grid` Strudel cycles wide (the per-track "cycles" control).
// A take whose `length` spans more cycles than one grid wraps onto successive
// lanes (top → bottom), so a long pedal-steel phrase stays on-screen instead of
// scrolling off. A playhead sweeps each lane left→right and wraps to the next,
// following loop playback.
//
// Two draw paths:
//   • static   — a recorded loop region [startFrame,endFrame] of an AudioBuffer
//                (the region slides live with the nudge offset).
//   • live     — while recording: min/max peak bins accumulated so far, wrapped
//                into lanes with a record-head at the current input position.
//
// Both map a musical position (cycles) → lane + x via the same grid width, so
// stretching the loop visually stretches the take across more/fewer lanes.
//
// Two optional hooks serve the inline Strudel widget (looper-strudel.js), which
// has no track row around the canvas to say what it's showing: `getLabel()`
// returns a short caption drawn top-left every frame (track name + state) —
// or `{ text, big }`, where `big` is drawn large in the middle of the canvas
// (the count-in number, legible from playing distance) — and `emptyText`
// replaces the "no loop yet" hint. `normalize` zooms the waveform so the
// take's loudest peak fills the lane: an instrument-level take peaks well
// under full scale, which at true scale is a hairline in a thin strip. The
// rig panel leaves it off (true scale reads as level there).
//
// Colours come from the active theme (rig-colors.js): lanes alternate the
// accent and cyan tokens, the playhead is pink. `getColor()` — the widget's
// `color` option — overrides the lane colour with one CSS colour. Recording
// stays red on every theme. A stopped lane repaints on a theme change.

import { rigColors } from './rig-colors.js';

// Zoom for a normalized lane: bring `peak` up to full lane height, but no
// further than MAX_ZOOM — a silent take stays a flat line, not blown-up hiss.
const MAX_ZOOM = 40;
export function normalizeZoom(peak, floor = 1 / MAX_ZOOM) {
  return 1 / Math.max(floor, Math.min(1, peak > 0 ? peak : 0));
}

export function createLooperRenderer({ canvas, getView, getRecordView, getLabel = null, emptyText = 'no loop yet — click ● to record', normalize = false, getColor = null }) {
  const ctx2d = canvas.getContext('2d');
  let peaks = null, peaksKey = '';
  let rafId = null, dpr = 1;
  // Live (recording) peak, tracked incrementally over the bins as they arrive.
  let livePeak = 0, liveSeen = 0;
  // This frame's colours: C = the theme's, own = the caller's override (or null).
  let C = rigColors(), own = null;

  function resize() {
    dpr = Math.min(2, window.devicePixelRatio || 1);
    const r = canvas.getBoundingClientRect();
    canvas.width  = Math.max(1, Math.round(r.width  * dpr));
    canvas.height = Math.max(1, Math.round(r.height * dpr));
    paintOnce();
  }

  // Min/max peaks over a buffer region [startFrame,endFrame), at fixed
  // resolution; sampled per-lane at draw time. Cached by region identity.
  function ensurePeaks(buffer, startFrame, endFrame) {
    const key = `${startFrame}:${endFrame}:${buffer.length}`;
    if (peaks && peaksKey === key && peaks.buffer === buffer) return peaks;
    const data = buffer.getChannelData(0);
    const n = Math.max(1, endFrame - startFrame);
    const bins = Math.max(256, Math.min(4096, n));
    const min = new Float32Array(bins), max = new Float32Array(bins);
    const per = n / bins;
    for (let i = 0; i < bins; i++) {
      const s = startFrame + Math.floor(i * per);
      const e = Math.min(endFrame, startFrame + Math.floor((i + 1) * per));
      let lo = 1, hi = -1;
      for (let j = s; j < e; j++) { const v = data[j]; if (v < lo) lo = v; if (v > hi) hi = v; }
      if (e <= s) { lo = 0; hi = 0; }
      min[i] = lo; max[i] = hi;
    }
    let peak = 0;
    for (let i = 0; i < bins; i++) { if (max[i] > peak) peak = max[i]; if (-min[i] > peak) peak = -min[i]; }
    peaks = { min, max, buffer, peak }; peaksKey = key;
    return peaks;
  }

  function laneBg(L, laneH, W) {
    const y0 = L * laneH;
    ctx2d.fillStyle = C.laneBg;
    ctx2d.fillRect(0, y0 + 1, W, laneH - 2);
    ctx2d.strokeStyle = C.laneMid;
    ctx2d.beginPath(); ctx2d.moveTo(0, y0 + laneH * 0.5); ctx2d.lineTo(W, y0 + laneH * 0.5); ctx2d.stroke();
  }

  function drawHead(cyclePos, grid, lanes, laneH, W, colour) {
    const L = Math.min(lanes - 1, Math.floor(cyclePos / grid));
    const x = Math.round(((cyclePos - L * grid) / grid) * W) + 0.5;
    ctx2d.strokeStyle = colour;
    ctx2d.lineWidth = 2 * dpr;
    ctx2d.beginPath(); ctx2d.moveTo(x, L * laneH); ctx2d.lineTo(x, (L + 1) * laneH); ctx2d.stroke();
    ctx2d.lineWidth = 1;
  }

  function drawEmpty(W, H) {
    ctx2d.fillStyle = 'rgba(148,163,184,0.55)';
    ctx2d.font = `${12 * dpr}px ui-monospace, monospace`;
    ctx2d.textAlign = 'center'; ctx2d.textBaseline = 'middle';
    ctx2d.fillText(typeof emptyText === 'function' ? emptyText() : emptyText, W / 2, H / 2);
  }

  function drawLabel(text) {
    ctx2d.font = `${11 * dpr}px ui-monospace, monospace`;
    ctx2d.textAlign = 'left'; ctx2d.textBaseline = 'top';
    const x = 6 * dpr, y = 4 * dpr;
    const w = ctx2d.measureText(text).width;
    ctx2d.fillStyle = 'rgba(2,4,12,0.62)';
    ctx2d.fillRect(x - 3 * dpr, y - 2 * dpr, w + 6 * dpr, 15 * dpr);
    ctx2d.fillStyle = 'rgba(226,232,240,0.92)';
    ctx2d.fillText(text, x, y);
  }
  function drawBig(text, W, H) {
    const px = Math.max(14 * dpr, Math.min(H * 0.7, 96 * dpr));
    ctx2d.font = `600 ${px}px ui-monospace, monospace`;
    ctx2d.textAlign = 'center'; ctx2d.textBaseline = 'middle';
    ctx2d.fillStyle = 'rgba(248,113,113,0.9)';
    ctx2d.fillText(text, W / 2, H / 2);
  }

  function drawStatic(view, W, H) {
    const grid = view.grid > 0 ? view.grid : 1;
    const length = view.length > 0 ? view.length : grid;
    const lanes = Math.max(1, Math.ceil(length / grid - 1e-6));
    const laneH = H / lanes;
    const P = ensurePeaks(view.buffer, view.startFrame, view.endFrame);
    const cols = Math.max(1, Math.round(W));
    const zoom = normalize ? normalizeZoom(P.peak) : 1;

    for (let L = 0; L < lanes; L++) {
      const a = Math.min(1, (L * grid) / length);
      const b = Math.min(1, ((L + 1) * grid) / length);
      const y0 = L * laneH, mid = y0 + laneH * 0.5, amp = laneH * 0.45 * zoom;
      laneBg(L, laneH, W);
      if (b <= a) continue;
      ctx2d.strokeStyle = own || ((L % 2) ? C.laneB : C.laneA);
      ctx2d.beginPath();
      for (let x = 0; x < cols; x++) {
        const frac = a + (b - a) * (x / cols);
        const bi = Math.min(P.min.length - 1, Math.floor(frac * P.min.length));
        const px = x + 0.5;
        ctx2d.moveTo(px, mid - P.max[bi] * amp);
        ctx2d.lineTo(px, mid - P.min[bi] * amp);
      }
      ctx2d.stroke();
    }
    if (view.playhead01 != null) {
      drawHead(Math.max(0, Math.min(length, view.playhead01 * length)), grid, lanes, laneH, W, C.head);
    }
  }

  function drawLive(rv, W, H) {
    const grid = rv.grid > 0 ? rv.grid : 1;
    const sr = rv.sampleRate || 48000;
    const cyclesPerBin = (rv.binSamples / sr) * (rv.cps > 0 ? rv.cps : 0.5);
    const head = Math.max(0, rv.headCycle || 0);
    const lanes = Math.max(1, Math.ceil((head + 1e-3) / grid));
    const laneH = H / lanes;
    for (let L = 0; L < lanes; L++) laneBg(L, laneH, W);
    // Normalized: zoom to the loudest peak so far. The floor is higher than
    // for a finished take (0.1 → at most 10×), so the input's noise floor
    // before the first note isn't drawn as a full-height band.
    let zoom = 1;
    if (normalize) {
      if (rv.bins < liveSeen) { livePeak = 0; liveSeen = 0; }      // a new take started
      for (let i = liveSeen; i < rv.bins; i++) {
        if (rv.max[i] > livePeak) livePeak = rv.max[i];
        if (-rv.min[i] > livePeak) livePeak = -rv.min[i];
      }
      liveSeen = rv.bins;
      zoom = normalizeZoom(livePeak, 0.1);
    }

    // Draw each peak bin at/after the musical IN at its lane+x.
    for (let i = rv.inBin; i < rv.bins; i++) {
      const cycle = (i - rv.inBin) * cyclesPerBin;
      if (cycle < 0 || cycle > lanes * grid) continue;
      const L = Math.min(lanes - 1, Math.floor(cycle / grid));
      const x = Math.round(((cycle - L * grid) / grid) * W) + 0.5;
      const y0 = L * laneH, mid = y0 + laneH * 0.5, amp = laneH * 0.45 * zoom;
      ctx2d.strokeStyle = own || ((L % 2) ? C.laneBLive : C.laneALive);
      ctx2d.beginPath();
      ctx2d.moveTo(x, mid - rv.max[i] * amp);
      ctx2d.lineTo(x, mid - rv.min[i] * amp);
      ctx2d.stroke();
    }
    // Bright red record-head at the current input position.
    drawHead(head, grid, lanes, laneH, W, 'rgba(248,113,113,0.98)');
  }

  function draw() {
    const W = canvas.width, H = canvas.height;
    ctx2d.clearRect(0, 0, W, H);
    C = rigColors();
    own = getColor ? (getColor() || null) : null;
    const rv = getRecordView?.();
    const view = (rv && rv.recording) ? null : getView?.();
    if (rv && rv.recording) drawLive(rv, W, H);
    else if (view && view.buffer) drawStatic(view, W, H);
    else drawEmpty(W, H);
    const label = getLabel?.();
    if (label && typeof label === 'object') {
      if (label.big) drawBig(label.big, W, H);
      if (label.text) drawLabel(label.text);
    } else if (label) drawLabel(label);
  }

  function paintOnce() { try { draw(); } catch (e) { console.warn('[qualia] looper draw failed:', e); } }

  function loop() { draw(); rafId = requestAnimationFrame(loop); }
  function start() { if (rafId == null) rafId = requestAnimationFrame(loop); }
  function stop() {
    if (rafId != null) { cancelAnimationFrame(rafId); rafId = null; }
    paintOnce();   // final repaint clears the moving playhead
  }
  function invalidate() { peaks = null; peaksKey = ''; paintOnce(); }

  const ro = (typeof ResizeObserver !== 'undefined') ? new ResizeObserver(resize) : null;
  ro?.observe(canvas);
  resize();
  // A lane that isn't animating would keep the old theme's colours.
  const onTheme = () => { if (rafId == null) paintOnce(); };
  window.addEventListener('voidstar:themechange', onTheme);

  return {
    start, stop, invalidate, paintOnce, resize,
    dispose: () => { stop(); ro?.disconnect(); window.removeEventListener('voidstar:themechange', onTheme); },
  };
}
