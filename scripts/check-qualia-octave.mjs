// Checks the polyphonic octave pedal (src/lib/qualia/worklets/octave.js):
//   node scripts/check-qualia-octave.mjs
//
// Drives the REAL worklet DSP (OctaveCore, reached through the registered
// processor in a stubbed AudioWorklet scope) in node:
// - bypass and "direct only" are bit-exact pass-through (zero added latency);
// - each voice turns a sine at f into a clean sine at f/2 (−1), f/4 (−2) or
//   2f (+1) across 80 Hz…1 kHz, at about unity level (the calibration);
// - the octave voice comes in at full level from the start of a note (the
//   band-polarity coherence settles inside the attack);
// - a four-note chord comes out as four sub-octave notes, with little energy
//   off their harmonic grids (the poly part — no pitch detection);
// - the octave voice's lag behind the dry signal is measured and bounded;
// - NaN input can't poison the filter bank; CPU per render quantum is printed.

let Processor = null;
globalThis.AudioWorkletProcessor = class {
  constructor() { this.port = { postMessage() {}, onmessage: null }; }
};
globalThis.registerProcessor = (_name, cls) => { Processor = cls; };
globalThis.sampleRate = 48000;
await import('../src/lib/qualia/worklets/octave.js');
if (!Processor) { console.error('check-qualia-octave: worklet did not registerProcessor'); process.exit(1); }
const OctaveCore = new Processor({}).core.constructor;

let failed = 0;
function check(name, cond, detail = '') {
  if (cond) console.log(`  ok   ${name}${detail ? ` — ${detail}` : ''}`);
  else { failed++; console.error(`  FAIL ${name}${detail ? ` — ${detail}` : ''}`); }
}

const SR = 48000;
const Q = 128;
// Knob value that puts a voice at unity (gain = 1.5 × knob).
const UNITY = 1 / 1.5;

/** Run a mono signal through a core in 128-frame quanta (padded to a whole quantum). */
function run(core, x) {
  const N = Math.ceil(x.length / Q) * Q;
  const xin = new Float32Array(N); xin.set(x);
  const out = new Float32Array(N);
  for (let o = 0; o < N; o += Q) core.process(xin.subarray(o, o + Q), out.subarray(o, o + Q), Q);
  return out.subarray(0, x.length);
}
function make(params) { const c = new OctaveCore(SR); c.setParams({ on: true, direct: 0, sub1: 0, sub2: 0, up: 0, tone: 1, ...params }); return c; }
function sine(f, a, sec, startSec = 0) {
  const n = Math.round(sec * SR), x = new Float32Array(n);
  for (let i = Math.round(startSec * SR); i < n; i++) x[i] = a * Math.sin(2 * Math.PI * f * i / SR);
  return x;
}
/** Amplitude of the component at f over x[a..b) (Goertzel). */
function amp(x, f, a, b) {
  let s1 = 0, s2 = 0; const c = 2 * Math.cos(2 * Math.PI * f / SR);
  for (let i = a; i < b; i++) { const s = x[i] + c * s1 - s2; s2 = s1; s1 = s; }
  return Math.sqrt(Math.max(0, s1 * s1 + s2 * s2 - c * s1 * s2)) * 2 / (b - a);
}
function rms(x, a = 0, b = x.length) { let t = 0; for (let i = a; i < b; i++) t += x[i] * x[i]; return Math.sqrt(t / (b - a)); }
const db = (v) => 20 * Math.log10(v);
const freqs = []; for (let f = 80; f <= 1000; f *= Math.pow(2, 1 / 4)) freqs.push(f);

// ── bypass / direct ──
{
  const x = new Float32Array(SR * 0.2); for (let i = 0; i < x.length; i++) x[i] = Math.sin(i * 0.037) * 0.5 + Math.sin(i * 0.31) * 0.2;
  const off = new OctaveCore(SR); off.setParams({ on: false });
  const y = run(off, x);
  check('bypassed: bit-exact pass-through', y.every((v, i) => v === x[i]));
  const dir = make({ direct: 1 });
  const y2 = run(dir, x);
  check('engaged, direct only: bit-exact pass-through (no added latency)', y2.every((v, i) => v === x[i]));
}

// ── per-voice sweeps ──
for (const [voice, ratio, tol] of [['sub1', 0.5, 3], ['sub2', 0.25, 3], ['up', 2, 4]]) {
  const lv = [], pur = [];
  for (const f of freqs) {
    const y = run(make({ [voice]: UNITY }), sine(f, 0.25, 0.4));
    const a = amp(y, f * ratio, SR * 0.2, SR * 0.4);
    lv.push(db(a / 0.25));
    pur.push(a / (rms(y, SR * 0.2, SR * 0.4) * Math.SQRT2));
  }
  const lo = Math.min(...lv), hi = Math.max(...lv), minPur = Math.min(...pur);
  check(`${voice}: level within ±${tol} dB of unity, 80 Hz…1 kHz`, lo > -tol && hi < tol, `${lo.toFixed(1)}…${hi.toFixed(1)} dB`);
  check(`${voice}: output is the shifted tone (≥95% of its energy)`, minPur > 0.95, `worst ${(minPur * 100).toFixed(1)}%`);
}

// ── onset: full level from the start of the note ──
for (const [voice, ratio] of [['sub1', 0.5], ['sub2', 0.25]]) {
  let worst = 0;
  for (const f of freqs) {
    const y = run(make({ [voice]: UNITY }), sine(f, 0.25, 0.5, 0.1));
    const early = amp(y, f * ratio, SR * 0.13, SR * 0.18), late = amp(y, f * ratio, SR * 0.35, SR * 0.5);
    worst = Math.min(worst, db(early / late));
  }
  check(`${voice}: 30–80 ms into a note is within 1.5 dB of steady state`, worst > -1.5, `worst ${worst.toFixed(1)} dB`);
}

// ── chord: four sub-octave notes, little off-grid energy ──
// A steel E major grip (E3 G#3 B3 E4), each note with 5 decaying harmonics,
// transposed up a semitone at a time so the partials land at every position
// relative to the band grid. Close voicings in the low bands are the
// filter bank's hardest case (two partials sharing a band beat).
{
  let worstSpread = 0, worstOn = 1, worstAt = '', worstOnAt = '';
  const a = SR * 0.4, b = SR * 1.0;
  for (let semi = 0; semi < 7; semi++) {
    const tr = Math.pow(2, semi / 12);
    const f0s = [164.81, 207.65, 246.94, 329.63].map((f) => f * tr);
    const n = SR * 1.0, x = new Float32Array(n);
    for (const f of f0s) for (let h = 1; h <= 5; h++) {
      const am = 0.08 / h;
      for (let i = 0; i < n; i++) x[i] += am * Math.sin(2 * Math.PI * f * h * i / SR + h);
    }
    const y = run(make({ sub1: UNITY, tone: 0.5 }), x);
    const subs = f0s.map((f) => amp(y, f / 2, a, b));
    const spread = db(Math.max(...subs) / Math.min(...subs));
    if (spread > worstSpread) { worstSpread = spread; worstAt = `+${semi} st: ` + f0s.map((f, i) => `${(f / 2).toFixed(0)}Hz ${db(subs[i] / 0.08).toFixed(1)}dB`).join(' · '); }
    // Energy on the sub notes' harmonic grids (k·f0/2) vs total, via a fine scan.
    let on = 0, tot = 0;
    for (let f = 40; f <= 1200; f += 2) {
      const e = amp(y, f, a, b) ** 2;
      tot += e;
      if (f0s.some((f0) => { const k = Math.round(f / (f0 / 2)); return k >= 1 && Math.abs(f - k * f0 / 2) < 4; })) on += e;
    }
    if (on / tot < worstOn) { worstOn = on / tot; worstOnAt = `+${semi} st`; }
  }
  check('chord: all four sub-octave fundamentals present (within 9 dB), 7 transpositions', worstSpread < 9, `worst ${worstAt}`);
  check('chord: ≥75% of the octave voice on the sub notes\' harmonics', worstOn > 0.75, `worst ${(100 * worstOn).toFixed(1)}% at ${worstOnAt}`);
}

// ── range: only notes below the range knob get the octave ──
{
  // range knob → Hz is 80·30^k (worklet RANGE_LO/HI); 220 Hz:
  const k = Math.log(220 / 80) / Math.log(2400 / 80);
  const n = SR * 0.5, x = new Float32Array(n);
  for (let i = 0; i < n; i++) x[i] = 0.2 * Math.sin(2 * Math.PI * 110 * i / SR) + 0.2 * Math.sin(2 * Math.PI * 880 * i / SR);
  const full = run(make({ sub1: UNITY, range: 1 }), x), lim = run(make({ sub1: UNITY, range: k }), x);
  const lowKeep = db(amp(lim, 55, SR * 0.25, n) / amp(full, 55, SR * 0.25, n));
  const highCut = db(amp(lim, 440, SR * 0.25, n) / amp(full, 440, SR * 0.25, n));
  check('range 220 Hz: a 110 Hz note keeps its sub-octave, an 880 Hz note loses it', lowKeep > -1.5 && highCut < -20,
    `110 Hz ${lowKeep.toFixed(1)} dB · 880 Hz ${highCut.toFixed(1)} dB`);
}

// ── lag of the octave voice behind the dry note ──
{
  const lags = [];
  for (const f of [100, 200, 400, 1000]) {
    const y = run(make({ sub1: UNITY }), sine(f, 0.25, 0.3, 0.1));
    // envelope: |y| peak per 1 ms; lag = time to reach half the steady peak
    const steady = Math.max(...y.subarray(SR * 0.25, SR * 0.3).map(Math.abs));
    let t = 0;
    for (let i = SR * 0.1; i < y.length; i++) if (Math.abs(y[i]) > steady * 0.5) { t = (i - SR * 0.1) / SR; break; }
    lags.push([f, t * 1000]);
  }
  const worst = Math.max(...lags.map((l) => l[1]));
  check('octave voice lag (to half level) ≤ 25 ms; dry path is 0', worst <= 25,
    lags.map(([f, ms]) => `${f}Hz ${ms.toFixed(1)}ms`).join(' · '));
}

// ── NaN robustness ──
{
  const c = make({ sub1: UNITY, sub2: UNITY, up: UNITY });
  const x = sine(220, 0.25, 0.2); x[1000] = NaN; x[1001] = Infinity;
  const y = run(c, x);
  const tail = y.subarray(SR * 0.1);
  check('NaN/Inf input: bank recovers, output finite afterwards', tail.every(Number.isFinite) && rms(tail) > 0.05);
}

// ── CPU ──
{
  const x = new Float32Array(SR * 4); for (let i = 0; i < x.length; i++) x[i] = Math.random() * 0.5 - 0.25;
  for (const [label, p] of [['−1 only', { sub1: 1 }], ['all three voices', { sub1: 1, sub2: 1, up: 1 }]]) {
    const c = make(p); run(c, x.subarray(0, SR));   // warm the JIT
    const t = performance.now(); run(c, x); const ms = performance.now() - t;
    const pct = (ms / 4000) * 100;
    check(`CPU (${label}) under 25% of one core`, pct < 25, `${pct.toFixed(1)}% of realtime in node`);
  }
}

if (failed) { console.error(`check-qualia-octave: ${failed} failed`); process.exit(1); }
console.log('check-qualia-octave: all ok');
