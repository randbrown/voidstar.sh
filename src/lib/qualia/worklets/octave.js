// Polyphonic octave pedal — AudioWorklet processor (OC-5 Poly / POG-style).
//
// No pitch detection. The signal is split by a bank of narrow COMPLEX
// band-pass filters into analytic sub-bands, ideally one partial per band, and
// each band is pitch-shifted on its own by acting on its phase:
//
//   y_k = A·e^{jθ}            one band (2-stage complex one-pole resonator)
//   up    = y²/|y|  = A·e^{j2θ}     octave up — exact, no ambiguity
//   down1 = ±√y·√|y| = A·e^{jθ/2}   octave down — phase halved
//   down2 = ±√down1·√|down1|        two octaves down — phase quartered
//
// A note is a stack of partials n·f0; halving every partial gives n·f0/2 — the
// note an octave down with its own harmonic series. Chords, bar slides and
// pedal/lever bends track for free because nothing ever estimates a pitch.
//
// Phase halving has a sign ambiguity (√ has two branches). Per band it's made
// continuous by a branch tracker: the principal √ jumps by π whenever θ
// crosses the negative real axis, so a sign bit toggles there (a complex
// flip-flop divider). That leaves each band's sub-octave with an arbitrary but
// FIXED polarity — harmless between bands that carry different partials, but
// two neighbouring bands sharing one partial could cancel. A coherence pass
// (once per render quantum) measures each band's correlation with the band
// below and, when it's clearly negative, flips that band's polarity (±1 for
// down1, a quarter-turn rotation for down2), ramped over the next quantum.
//
// The dry signal passes straight through (zero added latency; this node runs in
// the same render quantum as the rest of the graph). Only the octave voices lag
// — by the band filters' rise time. Narrow bands separate close chord tones
// but respond slowly, so the low bands are held to a minimum bandwidth:
// measured to half level, ~10 ms below ~250 Hz, ~5 ms at 400 Hz, ~2 ms at
// 1 kHz (scripts/check-qualia-octave.mjs prints it). Close low voicings are
// the hard case — two partials sharing one band beat instead of dividing.
//
// Messages in (port): { on?, direct?, sub1?, sub2?, up?, range?, tone? } (0…1
// knobs, see setParams) · { cmd:'dispose' }.
//
// The DSP lives in OctaveCore (no worklet globals) so scripts/check-qualia-
// octave.mjs drives the real code in node via the registered processor's
// `.core`. No `export`s: worklet modules may be loaded as classic scripts.

const OCT_F_LO   = 55;      // lowest band centre (Hz) — below a steel's lowest string
const OCT_F_HI   = 2400;    // highest band centre — above this the sub voices are dark anyway
const OCT_BW_MIN = 24;      // minimum per-stage bandwidth (Hz) — caps the low-band lag
const OCT_BW_Q   = 0.12;    // per-stage bandwidth as a fraction of centre, above the floor
const OCT_STEP   = 0.7;     // band spacing as a fraction of the per-stage bandwidth
const COH_TC     = 0.006;   // coherence correlation smoothing (s)
const COH_THRESH = 0.3;     // |corr| / energy needed before a polarity flip
// Output calibration — a sine swept 80 Hz…1 kHz comes out of each voice at
// ~unity RMS (measured by scripts/check-qualia-octave.mjs; 2× restores the
// analytic signal's missing negative-frequency half, the rest is band overlap).
const OCT_K_DOWN1 = 1.36;
const OCT_K_DOWN2 = 1.02;
const OCT_K_UP    = 2.72;
const RANGE_LO = 80, RANGE_HI = 2400;   // range knob span (Hz, log)
const TONE_LO  = 250, TONE_HI = 6000;   // octave-voice low-pass span (Hz, log)

const clamp01 = (v) => (v > 1 ? 1 : v > 0 ? +v : 0);

class OctaveCore {
  constructor(sr) {
    this.sr = sr;
    // Band layout: constant bandwidth OCT_BW_MIN at the bottom, constant-Q
    // above where f·Q passes it; centres step by OCT_STEP of the bandwidth.
    const fc = [], bw = [];
    for (let f = OCT_F_LO; f <= OCT_F_HI;) {
      const b = Math.max(OCT_BW_MIN, f * OCT_BW_Q);
      fc.push(f); bw.push(b);
      f += b * OCT_STEP;
    }
    const B = this.B = fc.length;
    this.fc = Float64Array.from(fc);
    this.bw = Float64Array.from(bw);
    this.pr = new Float64Array(B); this.pi = new Float64Array(B); this.g = new Float64Array(B);
    for (let k = 0; k < B; k++) {
      const r = Math.exp(-Math.PI * bw[k] / sr), w = 2 * Math.PI * fc[k] / sr;
      this.pr[k] = r * Math.cos(w); this.pi[k] = r * Math.sin(w); this.g[k] = 1 - r;
    }
    // Filter states (2 complex stages)
    this.s1r = new Float64Array(B); this.s1i = new Float64Array(B);
    this.s2r = new Float64Array(B); this.s2i = new Float64Array(B);
    // Branch trackers
    this.prevY = new Float64Array(B); this.sg1 = new Float64Array(B).fill(1);
    this.prevZ = new Float64Array(B); this.sg2 = new Float64Array(B).fill(1);
    // Coherence: per-quantum accumulators + smoothed values (band k vs k-1)
    this.a1 = new Float64Array(B); this.ae1 = new Float64Array(B);
    this.a2r = new Float64Array(B); this.a2i = new Float64Array(B); this.ae2 = new Float64Array(B);
    this.c1 = new Float64Array(B); this.e1 = new Float64Array(B);
    this.c2r = new Float64Array(B); this.c2i = new Float64Array(B); this.e2 = new Float64Array(B);
    // Polarity: down1 ±1, down2 rotation (cos, sin) ∈ {1, j, −1, −j}; prev = ramp start
    this.p1 = new Float64Array(B).fill(1);  this.p1Prev = new Float64Array(B).fill(1);
    this.q2r = new Float64Array(B).fill(1); this.q2i = new Float64Array(B);
    this.q2rPrev = new Float64Array(B).fill(1); this.q2iPrev = new Float64Array(B);
    // Range weights (target + smoothed)
    this.w = new Float64Array(B).fill(1); this.wT = new Float64Array(B).fill(1);
    // Knobs + ramped gains
    this.on = false; this.fade = 0;   // fade: 0 = bypassed, 1 = fully engaged
    this.knob = { direct: 1, sub1: 0.7, sub2: 0, up: 0, range: 1, tone: 0.5 };
    this.gD = 1; this.g1 = 0; this.g2 = 0; this.gU = 0;
    this.lpA = 0; this.lp1 = 0; this.lp2 = 0;
    this.setParams({});
  }

  setParams(m) {
    const k = this.knob;
    for (const n of ['direct', 'sub1', 'sub2', 'up', 'range', 'tone']) {
      if (m[n] != null && Number.isFinite(+m[n])) k[n] = clamp01(+m[n]);
    }
    if (m.on != null) this.on = !!m.on;
    // Range: the highest band that still gets octaved (half-octave roll-off above).
    const rHz = RANGE_LO * Math.pow(RANGE_HI / RANGE_LO, k.range);
    for (let b = 0; b < this.B; b++) {
      const o = Math.log2(this.fc[b] / rHz);          // octaves above the range
      const t = o <= 0 ? 1 : o >= 0.5 ? 0 : 1 - o / 0.5;
      this.wT[b] = k.range >= 0.999 ? 1 : t * t * (3 - 2 * t);
    }
    const tHz = TONE_LO * Math.pow(TONE_HI / TONE_LO, k.tone);
    this.lpA = 1 - Math.exp(-2 * Math.PI * tHz / this.sr);
  }

  reset() {
    for (const a of [this.s1r, this.s1i, this.s2r, this.s2i, this.prevY, this.prevZ,
      this.c1, this.e1, this.c2r, this.c2i, this.e2]) a.fill(0);
    this.sg1.fill(1); this.sg2.fill(1);
    this.p1.fill(1); this.p1Prev.fill(1); this.q2r.fill(1); this.q2i.fill(0);
    this.q2rPrev.fill(1); this.q2iPrev.fill(0);
    this.lp1 = this.lp2 = 0;
  }

  process(x, out, n) {
    const k = this.knob;
    // Gain targets: engaged → knobs; bypassed → dry unity, octaves silent.
    const fT = this.on ? 1 : 0;
    const f0 = this.fade, f1 = fT;
    if (f0 === 0 && f1 === 0) {          // fully bypassed: bit-exact copy, no DSP
      if (x) out.set(x.subarray(0, n)); else out.fill(0);
      return;
    }
    if (f0 === 0) this.reset();          // engaging from cold: start the bank clean
    this.fade = f1;
    // Knob → gain (0…1 → 0…1 for direct, 0…1.5 for the octave voices)
    const d0 = this.gD, d1 = 1 + (k.direct - 1) * f1;
    const a0 = this.g1, a1 = 1.5 * k.sub1 * f1;
    const b0 = this.g2, b1 = 1.5 * k.sub2 * f1;
    const u0 = this.gU, u1 = 1.5 * k.up * f1;
    this.gD = d1; this.g1 = a1; this.g2 = b1; this.gU = u1;
    const doUp = u0 > 0 || u1 > 0, do2 = b0 > 0 || b1 > 0;

    const B = this.B, pr = this.pr, pi = this.pi, g = this.g;
    const s1r = this.s1r, s1i = this.s1i, s2r = this.s2r, s2i = this.s2i;
    const prevY = this.prevY, sg1 = this.sg1, prevZ = this.prevZ, sg2 = this.sg2;
    const a1c = this.a1, ae1 = this.ae1, a2r = this.a2r, a2i = this.a2i, ae2 = this.ae2;
    const p1 = this.p1, p1P = this.p1Prev, q2r = this.q2r, q2i = this.q2i, q2rP = this.q2rPrev, q2iP = this.q2iPrev;
    const w = this.w, wT = this.wT;
    for (let b = 0; b < B; b++) { w[b] += (wT[b] - w[b]) * 0.25; a1c[b] = ae1[b] = a2r[b] = a2i[b] = ae2[b] = 0; }
    const lpA = this.lpA;
    let lp1 = this.lp1, lp2 = this.lp2;
    const inv = 1 / n;

    for (let i = 0; i < n; i++) {
      const xi = x ? x[i] : 0;
      const t = (i + 1) * inv, tt = 1 - t;
      let sum1 = 0, sum2 = 0, sumU = 0;
      let pz1r = 0, pz1i = 0, pz2r = 0, pz2i = 0;
      for (let b = 0; b < B; b++) {
        const Pr = pr[b], Pi = pi[b], G = g[b];
        // two cascaded complex one-pole resonators
        let r1 = s1r[b], i1 = s1i[b];
        const n1r = Pr * r1 - Pi * i1 + G * xi;
        const n1i = Pr * i1 + Pi * r1;
        s1r[b] = n1r; s1i[b] = n1i;
        const r2 = s2r[b], i2 = s2i[b];
        const yr = Pr * r2 - Pi * i2 + G * n1r;
        const yi = Pr * i2 + Pi * r2 + G * n1i;
        s2r[b] = yr; s2i[b] = yi;
        const m = Math.sqrt(yr * yr + yi * yi);
        const wb = w[b];
        if (m < 1e-12) { prevY[b] = yi; pz1r = pz1i = pz2r = pz2i = 0; continue; }
        if (doUp) sumU += wb * (yr * yr - yi * yi) / m;
        // octave down: branch-tracked phase halving (magnitude kept at m)
        if ((yi < 0) !== (prevY[b] < 0) && yr < 0) sg1[b] = -sg1[b];
        prevY[b] = yi;
        let z1r = sg1[b] * Math.sqrt(Math.max(0, m * (m + yr) * 0.5));
        let z1i = sg1[b] * Math.sqrt(Math.max(0, m * (m - yr) * 0.5));
        if (yi < 0) z1i = -z1i;
        // (sg1 multiplies both parts: z1 = sg1·(principal √y)·√m)
        const pp = p1P[b] * tt + p1[b] * t;
        sum1 += wb * pp * z1r;
        a1c[b] += z1r * pz1r + z1i * pz1i;   // Re(z1_k · conj z1_{k-1})
        ae1[b] += z1r * z1r + z1i * z1i;
        pz1r = z1r; pz1i = z1i;
        if (do2) {
          if ((z1i < 0) !== (prevZ[b] < 0) && z1r < 0) sg2[b] = -sg2[b];
          prevZ[b] = z1i;
          const z2r = sg2[b] * Math.sqrt(Math.max(0, m * (m + z1r) * 0.5));
          let z2i = sg2[b] * Math.sqrt(Math.max(0, m * (m - z1r) * 0.5));
          if (z1i < 0) z2i = -z2i;
          const cr = q2rP[b] * tt + q2r[b] * t, ci = q2iP[b] * tt + q2i[b] * t;
          sum2 += wb * (cr * z2r - ci * z2i);
          a2r[b] += z2r * pz2r + z2i * pz2i;  // z2_k · conj z2_{k-1}
          a2i[b] += z2i * pz2r - z2r * pz2i;
          ae2[b] += z2r * z2r + z2i * z2i;
          pz2r = z2r; pz2i = z2i;
        }
      }
      // tone: 2× one-pole low-pass on the octave-down voices
      const down = OCT_K_DOWN1 * (a0 * tt + a1 * t) * sum1 + OCT_K_DOWN2 * (b0 * tt + b1 * t) * sum2;
      lp1 += lpA * (down - lp1);
      lp2 += lpA * (lp1 - lp2);
      out[i] = (d0 * tt + d1 * t) * xi + lp2 + OCT_K_UP * (u0 * tt + u1 * t) * sumU;
    }
    this.lp1 = Math.abs(lp1) < 1e-25 ? 0 : lp1;
    this.lp2 = Math.abs(lp2) < 1e-25 ? 0 : lp2;

    // Coherence pass: align each band's sub-octave polarity with the band below.
    const cA = Math.exp(-n / (COH_TC * this.sr)), cB = 1 - cA;
    const c1 = this.c1, e1 = this.e1, c2r = this.c2r, c2i = this.c2i, e2 = this.e2;
    let bad = false;
    for (let b = 0; b < B; b++) {
      p1P[b] = p1[b]; q2rP[b] = q2r[b]; q2iP[b] = q2i[b];
      c1[b] = c1[b] * cA + a1c[b] * cB; e1[b] = e1[b] * cA + ae1[b] * cB;
      if (do2) { c2r[b] = c2r[b] * cA + a2r[b] * cB; c2i[b] = c2i[b] * cA + a2i[b] * cB; e2[b] = e2[b] * cA + ae2[b] * cB; }
      // flush denormals in the filter states; catch NaN/Inf (a bad input
      // sample would otherwise poison the recursive states for good)
      if (Math.abs(s1r[b]) < 1e-25) s1r[b] = 0; if (Math.abs(s1i[b]) < 1e-25) s1i[b] = 0;
      if (Math.abs(s2r[b]) < 1e-25) s2r[b] = 0; if (Math.abs(s2i[b]) < 1e-25) s2i[b] = 0;
      if (!(Math.abs(s2r[b]) + Math.abs(s2i[b]) < 1e6)) bad = true;
    }
    if (bad || !(Math.abs(this.lp2) < 1e6)) {
      this.reset();
      for (let i = 0; i < n; i++) { const v = x ? x[i] : 0; out[i] = Number.isFinite(v) ? v : 0; }
      return;
    }
    // Pairs (k-1, k): when their sub-octaves clearly oppose, re-align the
    // WEAKER band of the pair. Anchoring on the stronger band matters: a
    // strong partial straddling two bands must never flip because of a weak,
    // leakage-dominated neighbour (a chained bottom-up pass flipped whole runs
    // of strong bands at once — an audible polarity dip mid-note).
    for (let b = 1; b < B; b++) {
      const lo = b - 1, weak1 = e1[b] < e1[lo] ? b : lo;
      if (p1[b] * p1[lo] * c1[b] < -COH_THRESH * Math.sqrt(e1[b] * e1[lo])) p1[weak1] = -p1[weak1];
      if (!do2) continue;
      // down2: rel = q_k · conj(q_{k-1}) · C. Pick the quarter-turn for the
      // weaker band that maximises Re(rel), only when Re(rel) < 0 and |C| is
      // meaningful. q ∈ {1, j, −1, −j}.
      const Cr = c2r[b], Ci = c2i[b];
      if (Math.sqrt(Cr * Cr + Ci * Ci) <= COH_THRESH * Math.sqrt(e2[b] * e2[lo])) continue;
      const hr = q2r[b], hi = q2i[b], lr = q2r[lo], li = q2i[lo];
      // rel = (hr + j·hi)(lr − j·li)(Cr + j·Ci)
      const mr = hr * lr + hi * li, mi = hi * lr - hr * li;
      if (mr * Cr - mi * Ci >= 0) continue;
      if (e2[b] < e2[lo]) {
        // choose q_k maximising Re(q_k · A), A = conj(q_{k-1})·C
        const Ar = lr * Cr + li * Ci, Ai = lr * Ci - li * Cr;
        // Re(1·A)=Ar, Re(j·A)=−Ai, Re(−A)=−Ar, Re(−j·A)=Ai
        let qr = 1, qi = 0, v = Ar;
        if (-Ai > v) { qr = 0; qi = 1; v = -Ai; }
        if (-Ar > v) { qr = -1; qi = 0; v = -Ar; }
        if (Ai > v) { qr = 0; qi = -1; }
        q2r[b] = qr; q2i[b] = qi;
      } else {
        // choose q_{k-1} maximising Re(conj(q_{k-1}) · A), A = q_k·C
        const Ar = hr * Cr - hi * Ci, Ai = hr * Ci + hi * Cr;
        // Re(conj(1)·A)=Ar, Re(conj(j)·A)=Ai, Re(−A)=−Ar, Re(conj(−j)·A)=−Ai
        let qr = 1, qi = 0, v = Ar;
        if (Ai > v) { qr = 0; qi = 1; v = Ai; }
        if (-Ar > v) { qr = -1; qi = 0; v = -Ar; }
        if (-Ai > v) { qr = 0; qi = -1; }
        q2r[lo] = qr; q2i[lo] = qi;
      }
    }
  }
}

class OctaveProcessor extends AudioWorkletProcessor {
  constructor(options) {
    super();
    this.core = new OctaveCore(sampleRate);
    const po = (options && options.processorOptions) || {};
    this.core.setParams(po);
    this.port.onmessage = (e) => {
      const m = e.data || {};
      if (m.cmd === 'dispose') { this.dead = true; return; }
      this.core.setParams(m);
    };
  }
  process(inputs, outputs) {
    if (this.dead) return false;
    const out = outputs[0] && outputs[0][0];
    if (!out) return true;
    const x = inputs[0] && inputs[0][0];
    this.core.process(x || null, out, out.length);
    return true;
  }
}

registerProcessor('octave', OctaveProcessor);
