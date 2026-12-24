// Guardian — its ears: turns the app's audio frame (field.audio) into the
// musical signals the journey is choreographed with: whether anything is
// playing, how loud each band is, where the kicks fall, the tempo and a beat
// grid that never jumps, builds and drops. Pure (no GL, no DOM), deterministic,
// the same at any frame rate, and nothing is allocated per step: all state
// lives in typed arrays made once by makeBrain().
//
//   const brain = makeBrain();      // or makeBrain({ idleBpm: 90, release: 0.4, … }), see DEFAULTS
//   brain.step(audio, dt, t);       // once a frame; returns brain.o
//   brain.o                         // a plain object, updated in place
//   brain.reset()                   // starts over
//
// Feed it the audio frame as the app made it, not scaled by any slider:
// presence and tempo must not depend on how much the picture is asked to
// listen (./senses.js decides that, with what comes out of here).
// `dt` is the step in seconds. `t` is optional: real seconds on a steady clock
// (field.time; an offset is fine). It is only used to see how long a step
// really was when the app cut dt short (after a stall field.dt stops at 0.1 s,
// or at one and a half frames of the frame cap), or to supply the step if dt
// is missing. Steps longer than 1.5 s are taken as 1.5 s.
// Whatever arrives (no frame at all, NaN, a word where a number belongs)
// reads as silence, or as no time: nothing in here can be poisoned. And a step
// on which the frame could not be read leaves nothing behind: what comes back
// after it is not taken for a new hit.
//
// All of it is checked by scripts/check-qualia-guardian-ears.mjs (with --full:
// every tempo, kick pattern, detector preset and frame rate; that takes minutes).
//
// ── output (brain.o) ─────────────────────────────────────────────────────────
// time
//   dt          s      the step as it was taken: the dt given, or what the clock says where that
//                      was missing or cut short; 0..1.5. Everything below moved on by this much.
// presence
//   on          0..1   sound is present (smoothed; a connected but silent source is 0)
//   idle        0..1   1 - on. While idle a gentle internal clock keeps everything alive.
// bands                (fast attack / slow release; cross-faded to slow breathing when idle)
//   bass mids highs    0..1   absolute level
//   bassN midsN highsN 0..1   the same, stretched over each band's own range of the last ~8 s
//   energy      0..1   overall, fast
//   level       0..1   overall, slow (~4 s)
// transients           (kick = audio.beat, snare = audio.mids, hat = audio.highs)
//   kick snare hat     bool   true for exactly one step per hit
//   kickEnv snareEnv hatEnv   0..1, set by a hit, decaying
//   kickAmp     0..1   strength of the latest kick (1 real, ≤ 0.32 for an idle "virtual" one)
//   kickCount snareCount hatCount   running totals (kickCount includes virtual kicks)
// tempo
//   bpm         eased beats per minute: bpmMin..bpmMax (80..175); a tempo up to 3% over the
//               top is followed as it is if it was there from the start (up to 5% for its first
//               two seconds), anything faster at half speed (never outside 72..192.5)
//   period      seconds per beat as the grid runs right now (60 / bpm, not eased)
//   beatConf    0..1   how well recent kicks support the grid (≥ 0.5 = locked)
//   beatPhase   0..1   position inside the beat, predicted; never steps back, never jumps
//   beatCount   int    beats so far; +1 each time beatPhase wraps
//   beat        bool   true on the step beatCount advances
//   barPhase    0..1   4 beats;  bar  int = bars so far;  beatInBar 0..3
//   phrasePhase 0..1   16 beats; phrase int = phrases so far
//               (bar and phrase slide, never jump, so that a drop, or the first
//                kick after 8+ beats without one, becomes beat 1 of a phrase)
// structure
//   build       0..1   tension: the kick is gone while highs / energy climb
//   drop        bool   one step: the kick is back after a build, came in on a sharp
//                      step up in energy, or is the first thing out of a silence
//   dropEnv     0..1   set by a drop (1; 0.5 for the idle clock's own), decays over ~2 s
//   dropCount   int
//   calm        0..1   quiet / beatless passage (≈ 1 when idle)
// spectrum
//   spec        Float32Array(NSPEC) 0..1, log-spaced over bins 2 .. 0.7 n, fast attack / slow release
//   specN       Float32Array(NSPEC) 0..1, each band over its own range of the last ~8 s
//               (audio.spectrum is a list of numbers: bytes 0..255 if it is an array of bytes,
//                else 0..1, whichever arrives on a step; a bin that is no finite number is empty)
// kick ring
//   kicks       Float32Array(4)  seconds since each of the last 4 kicks (virtual ones
//                                included), newest first; 30 = never / long ago
//   kickAmps    Float32Array(4)  their strengths
//
// ── how the tempo is found (the part with history in it) ─────────────────────
// The app's kick detector has a cooldown (500 ms by default), so above 120 bpm
// it does not fire on every kick: from ~135 bpm it fires on every other one,
// and between 120 and ~133 bpm it fires as soon as the cooldown ends, i.e. up
// to ~80 ms late, until it slips a whole kick. So:
//   · every pair of recent kicks votes for the periods that put both of them on
//     a beat (or, for less, on the "and"); the winner is the tempo (induce()).
//   · kicks that came exactly one (shortest ever, and under 0.62 s) interval
//     after the previous one may be the cooldown talking and count for little.
//   · the bass band has a say (scorePeriod()): a period at which its bumps
//     repeat — one or two beats back, and a bar or two back — scores up to
//     1.5 × as much. The detector hides kicks, the band shows every one. It is
//     what tells 130 bpm from the 173 that the default preset's fires fit just
//     as well (4 beats where 130 has 3), and a 3-3-2 kick from the tempo a
//     third faster that its 1½-beat gaps would make.
//   · once a tempo is held, each kick gets a beat number, and a weighted line
//     through (beat number, time) gives period and phase (fitGrid()); a tempo
//     that has been held for a while resists a refit from a handful of kicks.
//   · a rival tempo has to explain the last 4+ kicks clearly better twice
//     running, or a little better three or more times running, to be adopted.
//   · the beat is where most kicks are: if most recent kicks sit on the "and",
//     the grid moves over by half a beat. When the kicks are split between the
//     two (two-step: 1 and 3&), it is where the snares are.
//   · the grid never jumps: every correction is paid off as a bounded change
//     of speed (0.4 … 2 × nominal), so beatPhase is continuous and monotone,
//     and it keeps running at the last tempo when the kicks stop.
//   · where both a tempo and its double fit the range (80–87.5 ↔ 160–175), the
//     slower one is taken first and the bass band decides: bumps on every beat
//     or on every half. A change of octave happens on a beat boundary.
//
// ── cost (node 22, one desktop core) ─────────────────────────────────────────
// About 2 µs a step. The tempo vote runs on the steps that carry a kick:
// 60–140 µs typically (95% of them under 165 µs).

import { NSPEC } from './kit.js';
import { num } from './util.js';

const NRING = 4, NIND = 8, NHIST = 12;
const NF = 512, FMASK = NF - 1, FDT = 0.0125;   // bass-flux history: 512 bins of 12.5 ms = 6.4 s
const NAC = 312, AC0 = 307;                      // what that history says about a lag, remembered per ⅛ bin for the length of one vote
const SPEC_MAX = 32768;                          // bins of a spectrum that are looked at (the largest analyser has 16384)
const PI = Math.PI;

/** A build this strong is one in earnest: the journey winds up for its drop, and the beat grid is kept in trust until it comes. */
export const BUILD_ON = 0.35;

// An option that is not a finite number is replaced by its default; time constants are at least 1 ms.
export const DEFAULTS = Object.freeze({
  bpmMin: 80, bpmMax: 175, // the tempo range. bpmMin 20..300; bpmMax at least 2.1 × bpmMin (every tempo needs an
                         // octave to live in, with some room) and at most 1000, or it becomes bpmMin × 175 / 80
  idleBpm: 80,           // tempo of the idle clock (kept inside the tempo range)
  idleKick: 0.32,        // strength of an idle (virtual) kick on the first beat of a bar
  idleDropBeats: 128,    // an idle swell + soft drop every this many beats (0 = never)
  rmsOn: 0.010,          // rms above which sound counts as present
  hold: 1.2, fade: 1.0,  // seconds of quiet before idle starts to fade in, and the fade
  attack: 0.015, release: 0.30,      // band followers (s)
  normT: 8,              // s: memory of the self-normalised bands
  normFloor: 0.05,       // the least range that is stretched to 0..1
  levelT: 4,             // s
  kickT: 0.20, snareT: 0.16, hatT: 0.08,          // envelope time constants (s)
  kickRefr: 0.10, snareRefr: 0.07, hatRefr: 0.045, // refractory (s)
  dropT: 1.1,            // s: dropEnv time constant
  dropRefr: 4.0,         // s (and at least 8 beats) between drops
  dropBuild: 0.30,       // build needed for "the kick is back" to count as a drop
  stepRatio: 1.8,        // bass-weighted energy vs its ~5 s average for a "step up" drop
  specAttack: 0.02, specRelease: 0.30,
});

// ── state layout (one Float64Array) ──────────────────────────────────────────
let _i = 0;
const IN_DT = _i++, IN_T = _i++;                       // step()'s arguments, parked here so nothing is boxed
const NOW = _i++, TPREV = _i++, PRIMED = _i++, HSTEP = _i++, HAVG = _i++, QUIET = _i++, BACK = _i++, ON = _i++;
const AB = _i++, AM = _i++, AH = _i++, AE = _i++, LV = _i++;
const LOB = _i++, HIB = _i++, LOM = _i++, HIM = _i++, LOH = _i++, HIH = _i++;
const EM = _i++, ES = _i++, HM = _i++, HS = _i++, TM = _i++, TS = _i++;
const GM = _i++, BUILD = _i++, BHOLD = _i++, CALM = _i++, DENV = _i++, DROPT = _i++, STEPT = _i++, IDLEB = _i++;
// transient channels: +0 the pulse as it is remembered (see hit()), +1 previous active, +2 time of last edge, +3 envelope,
//                     +4 pulse height at a fire, +5 pulse now (in), +6 refractory (constant), +7 age of a hit found this step, or -1 (out)
const CK = _i; _i += 8; const CS = _i; _i += 8; const CH = _i; _i += 8;
const LAMN = _i++, LAMD = _i++, LAM = _i++, KREAD = _i++, AGES = _i++, FRISE = _i++;    // (KREAD: the kick's pulse as it was last read)
const PER = _i++, PH = _i++, CNT = _i++, PERR = _i++, CONF = _i++, MISS = _i++, HELD = _i++, CHAL = _i++, CHALN = _i++, CHALS = _i++, CHALP = _i++;
const KN = _i++, HN = _i++, LASTK = _i++, MINIV = _i++, GOFF = _i++, GOFFT = _i++, NBAR = _i++, NPHR = _i++;
const OCTUP = _i++, OCTDN = _i++, OCTREQ = _i++, HAR = _i++, HAI = _i++, HBR = _i++, HBI = _i++, HCR = _i++, HCI = _i++, HSUM = _i++, PBASS = _i++;
const BPMS = _i++, KAMP = _i++, EDGEN = _i++, FBIN = _i++, FCNT = _i++, SNI = _i++, SNH = _i++;
// arguments and results of the helpers below (doubles never travel as call arguments)
const A_PMIN = _i++, A_PMAX = _i++, A_PCUR = _i++, A_SIGT = _i++, A_C = _i++, A_P0 = _i++, A_LAM = _i++, A_BEST = _i++, STAMP = _i++;
const R0 = _i++, R1 = _i++, R2 = _i++, R3 = _i++, R4 = _i++, R5 = _i++, R6 = _i++;
const NSTATE = _i;

// ── tuning that is not worth an option ───────────────────────────────────────
const H_MAX = 1.5;            // s: the longest step taken at face value
const RISE_RATIO = 1.2, RISE_MIN = 0.04;   // a pulse that grew by this much was re-fired
const SLEW_T = 0.07;          // s: time constant of a phase correction…
const SLEW_UP = 1.0, SLEW_DN = 0.6;        // …within these bounds on the change of speed
const C_TRACK = 0.25;         // confidence above which kicks are judged against the grid
const TOL_INT = 0.17, TOL_HALF = 0.12;     // beats: how far off a beat / an "and" a kick may land
const GAP_RE = 3.5;           // beats without a kick after which the next one is taken as a beat
const PIN_W = 0.25;           // weight of a kick that came exactly one cooldown after the last
const PIN_MAX = 0.62;         // s: the longest gap that can be a cooldown (the app's presets: 110 … 500 ms, fired up to ~80 ms late)
const SIG_T = 0.030;          // s: timing slack when voting (detector lateness)
const HALF_CREDIT = 0.45;     // a pair that is n + ½ beats apart counts this much
const ACF_W = 0.5;            // how much a period at which the bass bumps repeat is preferred (score × 1 … 1.5)
const ACF_LO = 0.40, ACF_HI = 0.75;   // correlation below / above which that counts for nothing / in full
const IND_SPAN = 7.0;         // s of kicks that vote
const IND_TAU = 5.0;          // s: recency weighting of the votes
const CHAL_MARGIN = 0.10;     // a rival tempo must score this much better, twice running, on at least 4 kicks …
const CHAL_MIN = 0.04, CHAL_SUM = 0.25;   // … or this little better 3+ times running, adding up to this much
const PRIOR = 2.5;            // beats²: how firmly a tempo that has been held resists a refit from few kicks
const HALF_SHARE = 0.62;      // share of recent kicks on the "and" above which the grid moves half a beat
const SPLIT_SHARE = 0.40;     // … and above this the kicks are split, and the snares settle it:
const SN_MIN = 4, SN_RATIO = 3;   // if (fading count, ×0.92 per snare) this many, and this many times more, sit on the "and"
const FIT_BEATS = 16;         // beats: memory of the line fit
const CONF_BEATS = 16;        // beats: confidence decay once kicks stop
const OCT_T = 6;              // s: memory of the bass-bump evidence
const IDLE_RELAX = 3;         // s: tempo relaxes to the idle clock
// The top of the tempo range has some give while a tempo is new: the first intervals of 170–175 bpm
// music, timed to a frame, often read a little over 175 and must not be halved. Once the kicks span
// TOP_SPAN seconds the tempo is known to about 1% at any frame rate, and the range is taken at its word
// (or syncopated kicks at 88–92 bpm, which all sit on one grid of eighths, would be read as 176–184).
// The thresholds are apart on purpose: a tempo just over the top must not flap between the two readings.
const TOP_SLACK = 0.955;      // a new tempo may have a beat this much shorter than 60 / bpmMax (175 → 183 bpm);
                              // once the kicks that vote span TOP_SPAN, a new tempo has to be inside the range proper
const TOP_FOLD = 0.94;        // a held tempo is halved at once past this (175 → 186 bpm) …
const TOP_HELD = 0.97;        // … and past this once it is known well (175 → 180.4 bpm)
const TOP_UP = 0.99;          // the bass may double a tempo only if that ends below this (175 → 176.8 bpm)
const TOP_SPAN = 2.0;         // s (the 8 kicks that vote span 2.3 s at 183 bpm: it has to be less than that)

// ── helpers ──────────────────────────────────────────────────────────────────
// No double is ever passed to or returned from a function in this file: a call
// the engine decides not to inline boxes each one on the heap (measured: 177
// bytes per step after a re-optimisation, with nothing but two clamp helpers
// taking numbers). Helpers read and write the state array instead, and the
// clamps are written out where they are used.

// A new hit on the transient channel at b? Leaves its age in seconds (≥ 0) in
// S[b + 7], or -1. A hit is the rising edge of `active`, or the pulse jumping
// back up (a render that skipped the tick on which `active` was true still
// sees the pulse).
// "Back up" is measured against the pulse as it is remembered, and that falls
// no faster than a pulse fades: on a step where it could not be read (it reads
// as 0) the pulse is still in flight, and when it shows again a step later,
// lower than it was, that is not a hit.
function hit(S, b, act) {
  const pul = S[b + 5], pp = S[b], pa = S[b + 1];
  const pf = pp * Math.exp(-S[LAM] * S[HSTEP]);
  S[b] = pul > pf ? pul : pf; S[b + 1] = act ? 1 : 0;
  S[b + 7] = -1;
  if (!((act && pa === 0) || pul > pp * RISE_RATIO + RISE_MIN)) return;
  const now = S[NOW];
  if (now - S[b + 2] < S[b + 6]) return;
  S[b + 2] = now;
  if (act) {
    if (pul > 0) S[b + 4] += (pul - S[b + 4]) * 0.5;
    S[b + 7] = S[AGES];
  } else {
    // only the pulse was seen: its decay since the fire says when that was
    const a = S[b + 4], h = S[HSTEP];
    let age = pul > 0 && a > pul ? Math.log(a / pul) / S[LAM] : 0;
    if (age > h) age = h;
    S[b + 7] = age;
  }
}

// How well period S[A_C] explains what was heard. Result in S[R3] (the kicks) and S[R4] (the bass: a factor 1 … 1 + ACF_W).
//   · the kick times kT[0..n) (newest first): every pair should be a whole
//     number of beats apart (full credit) or n + ½ (part credit);
//   · the bass band itself: do its bumps repeat at this period? The detector
//     hides kicks (cooldown) and fires late; the band shows every one of them.
//     With the default preset at 128–132 bpm the fires alone fit 4 beats of
//     173 as well as 3 beats of 130 — the bass does not. Measured as the
//     normalised correlation of the bass-flux history FL with itself one (or
//     two) beats earlier (0 … 1), which scales the score by 1 … 1 + ACF_W.
function scorePeriod(kT, kW, n, S, FL) {
  const c = S[A_C];
  let sum = 0, wsum = 0;
  const newest = kT[0], sx = S[A_SIGT] / c, sx2 = sx * sx;
  for (let i = 0; i < n - 1; i++) {
    const rec = Math.exp(-(newest - kT[i]) / IND_TAU) * kW[i];
    for (let j = i + 1; j < n; j++) {
      const x = (kT[i] - kT[j]) / c;
      const s2 = sx2 + 0.00012 * x * x;
      const xr = Math.round(x), ri = x - xr;
      let g = xr >= 1 ? Math.exp(-(ri * ri) / s2) : 0;
      const rh = x - Math.floor(x) - 0.5;
      const gh = HALF_CREDIT * Math.exp(-(rh * rh) / s2);
      if (gh > g) g = gh;
      const w = rec * kW[j];
      sum += w * g; wsum += w;
    }
  }
  const ks = wsum > 0 ? sum / wsum : 0;
  S[R3] = ks;
  let acf = 0;
  // (not worked out for a period that could not win even with the full bonus)
  if (S[FCNT] >= 144 && ks * (1 + ACF_W) * 1.02 > S[A_BEST]) {   // 1.8 s of history, or it says nothing
    // Two looks back, each worth half: one or two beats (whichever lies in 0.48 … 0.96 s), and four
    // times that (a bar or two). A straight kick repeats at both; a syncopated one (3-3-2, two-step)
    // only at the bar, and its commonest gap, 1½ beats, would otherwise pass for the beat of a tempo
    // a third faster. A tempo and its double look at the very same lags: this vote never takes sides
    // between them (that is decided further down, by where the bumps fall).
    let cl = c;
    while (cl > 0.96) cl *= 0.5;
    while (cl <= 0.48) cl *= 2;
    // many candidates are the same period to within a millisecond: the answer is kept per ⅛ bin
    const key = Math.round(cl * (8 / FDT)) - AC0;
    if (FL[NF + NAC + key] === S[STAMP]) acf = FL[NF + key];
    else {
      let lag = (key + AC0) * 0.125;
      const k1 = S[FBIN];
      for (let r = 0; r < 2; r++) {
        const l0 = Math.floor(lag), fr = lag - l0, m = S[FCNT] - l0 - 1;
        if (m < 96) break;                           // 1.2 s of overlap, or it says nothing
        let sxy = 0, sxx = 0, syy = 0;
        for (let i = 0; i < m; i++) {
          const a = FL[(k1 - i) & FMASK];
          const b0 = FL[(k1 - i - l0) & FMASK];
          const b = b0 + (FL[(k1 - i - l0 - 1) & FMASK] - b0) * fr;
          sxy += a * b; sxx += a * a; syy += b * b;
        }
        const den = sxx * syy;
        // measured: 0.7 … 0.9 where the kicks really repeat at this lag, up to 0.4 where bumps
        // smeared by a slow frame rate merely brush each other — only the former counts
        let q = den > 1e-14 ? (sxy / Math.sqrt(den) - ACF_LO) / (ACF_HI - ACF_LO) : 0;
        q = q > 0 ? (q < 1 ? q : 1) : 0;
        acf += 0.5 * q;
        lag *= 4;
      }
      FL[NF + key] = acf; FL[NF + NAC + key] = S[STAMP];
    }
  }
  S[R4] = 1 + ACF_W * acf;
}

// Tempo induction. Candidates are every division of every recent kick-to-kick
// span that lands in [S[A_PMIN], S[A_PMAX]]. Leaves the best period in S[R0],
// its score in S[R1] and the score of the current period S[A_PCUR] in S[R2]
// (the bass factors inside those scores in S[R5] and S[R6]).
function induce(kT, kW, n, S, FL) {
  const pMin = S[A_PMIN], pMax = S[A_PMAX], pCur = S[A_PCUR];
  let best = 0, bestS = -1, bestF = 1;
  // a new vote: what was remembered about the bass at each lag is out of date
  if (S[STAMP] >= 1e6) { for (let i = NF + NAC; i < NF + 2 * NAC; i++) FL[i] = 0; S[STAMP] = 0; }
  S[STAMP] += 1;
  const lim = n < 4 ? n - 1 : 3;                 // spans from the three newest kicks
  for (let i = 0; i < lim; i++) {
    for (let j = i + 1; j < n; j++) {
      const d = kT[i] - kT[j];
      if (d < 0.09) continue;
      if (d < pMin) {                            // faster than the fastest beat: it is a subdivision
        let c = d * 2;
        while (c < pMin) c *= 2;
        if (c <= pMax) {
          S[A_C] = c; S[A_BEST] = bestS; scorePeriod(kT, kW, n, S, FL);
          const s = S[R3] * S[R4];
          if (s > bestS) { bestS = s; best = c; bestF = S[R4]; }
        }
        continue;
      }
      let m = Math.ceil(d / pMax - 1e-9);
      if (m < 1) m = 1;
      for (; m <= 20; m++) {
        const c = d / m;
        if (c < pMin) break;
        S[A_C] = c; S[A_BEST] = bestS; scorePeriod(kT, kW, n, S, FL);
        // on a tie the slower reading wins: a kick on every beat, not on every other
        const s = S[R3] * S[R4] * (1 + 0.02 * (c - pMin) / (pMax - pMin));
        if (s > bestS) { bestS = s; best = c; bestF = S[R4]; }
      }
    }
  }
  S[R0] = best; S[R1] = bestS; S[R5] = bestF;
  if (pCur > 0) {
    S[A_C] = pCur; S[A_BEST] = -1; scorePeriod(kT, kW, n, S, FL);
    S[R2] = S[R3] * S[R4] * (1 + 0.02 * (pCur - pMin) / (pMax - pMin));
    S[R6] = S[R4];
  } else { S[R2] = 0; S[R6] = 1; }
}

// Weighted line through (beat number, time) of the labelled kicks, newest
// first, older ones fading, pulled towards the period S[A_P0] with strength
// S[A_LAM] (beats²: the spread of beat numbers at which data and prior weigh
// the same). Leaves the period in S[R0] (0 if it cannot be told) and the fitted
// time of beat hQ[0] in S[R1].
function fitGrid(hT, hQ, hW, n, S) {
  const t0 = hT[0], q0 = hQ[0];
  let sw = 0, sq = 0, st = 0, sqq = 0, sqt = 0;
  for (let i = 0; i < n; i++) {
    const q = hQ[i] - q0, t = hT[i] - t0;
    const w = hW[i] * Math.exp(q / FIT_BEATS);
    sw += w; sq += w * q; st += w * t; sqq += w * q * q; sqt += w * q * t;
  }
  const lam = S[A_LAM] * sw * sw;
  const den = sw * sqq - sq * sq + lam;
  if (n < 2 || !(den > 1e-9)) { S[R0] = 0; S[R1] = t0; return; }
  const slope = (sw * sqt - sq * st + lam * S[A_P0]) / den;
  S[R0] = slope; S[R1] = t0 + (st - slope * sq) / sw;
}

// One step of one brain: B is what makeBrain() made for it (its memory, its output, its
// options as numbers). This is one function for all brains, not one made anew inside each:
// an engine works the constants above into a function there is one copy of, and where there
// are several it reads every constant from memory each time it is used, which is slower and
// allocates a number here and there on every step. The quale has two brains (./senses.js).
function run(B, audio) {
  const S = B.S, kT = B.kT, kW = B.kW, hT = B.hT, hQ = B.hQ, hW = B.hW, ringT = B.ringT, FL = B.FL;
  const edges = B.edges, specR = B.specR, specLo = B.specLo, specHi = B.specHi, o = B.o;
  const P_MIN = B.P_MIN, P_MAX = B.P_MAX, P_IDLE = B.P_IDLE, RMS_ON = B.RMS_ON, HOLD = B.HOLD, FADE = B.FADE;
  const ATT = B.ATT, REL = B.REL, NORM_T = B.NORM_T, NORM_FLOOR = B.NORM_FLOOR, LEVEL_T = B.LEVEL_T;
  const KICK_T = B.KICK_T, SNARE_T = B.SNARE_T, HAT_T = B.HAT_T;
  const DROP_T = B.DROP_T, DROP_REFR = B.DROP_REFR, DROP_BUILD = B.DROP_BUILD, STEP_RATIO = B.STEP_RATIO;
  const IDLE_KICK = B.IDLE_KICK, IDLE_DROP_BEATS = B.IDLE_DROP_BEATS, SPEC_ATT = B.SPEC_ATT, SPEC_REL = B.SPEC_REL;
  // ── 1 · time ─────────────────────────────────────────────────────────────
  const dt = S[IN_DT], t = S[IN_T];
  let h = dt > 0 && dt < 1e6 ? dt : 0;
  if (t - t === 0) {                                 // (a finite t)
    if (S[PRIMED] !== 0) {
      const d = t - S[TPREV];
      // no dt given → take the clock; a long step whose clock moved further → the app cut it short
      if (h === 0 ? d > 0 : (h >= 0.09 && d > h * 1.2)) h = d;
    }
    S[TPREV] = t;
  }
  if (h > H_MAX) h = H_MAX;
  const now = (S[NOW] += h);
  S[HSTEP] = h;
  S[HAVG] += (h - S[HAVG]) * (S[PRIMED] !== 0 ? 0.05 : 1);
  let u = 0, v = 0;                                  // scratch: u for smoothstep, v for clamps

  // ── 2 · inputs ───────────────────────────────────────────────────────────
  // The one place the audio frame is read, by the rule everything from outside is read by
  // (num() in ./util.js): a level or a pulse is a finite number, held to its range (bands and
  // rms 0..1, pulses 0..4: a source may scale them up); anything else in its place (NaN,
  // Infinity, a word, nothing at all) is silence for this step. An onset's flag counts if it
  // is true. (The rule is written out here for a number, and num() only sees what is not
  // one: a number handed to a function may cost an allocation, and this runs every step.)
  // The bins of a spectrum are the one exception: there a string is not read as a number.
  let inB = 0, inM = 0, inH = 0, inT = 0, inR = 0;
  let kAct = false, kPul = 0, sAct = false, sPul = 0, hAct = false, hPul = 0;
  let spec = null, nSpec = 0;
  if (audio) {
    let y;
    const b = audio.bands;
    if (b) {
      y = b.bass; inB = typeof y === 'number' ? (y > 0 && y < Infinity ? (y < 1 ? y : 1) : 0) : num(y, 0, 1, 0);
      y = b.mids; inM = typeof y === 'number' ? (y > 0 && y < Infinity ? (y < 1 ? y : 1) : 0) : num(y, 0, 1, 0);
      y = b.highs; inH = typeof y === 'number' ? (y > 0 && y < Infinity ? (y < 1 ? y : 1) : 0) : num(y, 0, 1, 0);
      y = b.total; inT = (inB + inM + inH) / 3;                  // (what a frame without a total is taken to have)
      if (typeof y === 'number') { if (y - y === 0) inT = y > 0 ? (y < 1 ? y : 1) : 0; } else if (typeof y === 'string') inT = num(y, 0, 1, inT);
    }
    y = audio.rms; inR = typeof y === 'number' ? (y > 0 && y < Infinity ? (y < 1 ? y : 1) : 0) : num(y, 0, 1, 0);
    let e = audio.beat;
    if (e) { kAct = e.active === true; y = e.pulse; kPul = typeof y === 'number' ? (y > 0 && y < Infinity ? (y < 4 ? y : 4) : 0) : num(y, 0, 4, 0); }
    e = audio.mids;
    if (e) { sAct = e.active === true; y = e.pulse; sPul = typeof y === 'number' ? (y > 0 && y < Infinity ? (y < 4 ? y : 4) : 0) : num(y, 0, 4, 0); }
    e = audio.highs;
    if (e) { hAct = e.active === true; y = e.pulse; hPul = typeof y === 'number' ? (y > 0 && y < Infinity ? (y < 4 ? y : 4) : 0) : num(y, 0, 4, 0); }
    // a spectrum is a list with a length that is a number (its bins are read further down: each a finite number, or empty)
    spec = audio.spectrum;
    if (spec !== null && typeof spec === 'object') {
      y = spec.length;
      if (typeof y === 'number' && y >= 1 && y < Infinity) nSpec = y < SPEC_MAX ? y | 0 : SPEC_MAX;
    }
  }
  const hasSpec = nSpec > 0;

  // ── 3 · presence ─────────────────────────────────────────────────────────
  const lvl = inR > 0 ? inR : 0.5 * inT;
  const present = hasSpec && lvl > RMS_ON;
  if (present) {
    // sound after a real silence: remember for how long it has been back
    if (S[QUIET] > HOLD + 0.5 * FADE) S[BACK] = 0; else S[BACK] += h;
    S[QUIET] = 0;
  } else { S[QUIET] += h * (hasSpec ? 1 : 2.5); S[BACK] = 1e3; }
  u = (S[QUIET] - HOLD) / FADE; u = u > 0 ? (u < 1 ? u : 1) : 0;
  const onT = present ? 1 : 1 - u * u * (3 - 2 * u);
  if (S[PRIMED] === 0) {
    // first step: start from what is there, so nothing "arrives"
    S[ON] = present ? 1 : 0;
    S[AB] = S[LOB] = S[HIB] = inB; S[AM] = S[LOM] = S[HIM] = inM; S[AH] = S[LOH] = S[HIH] = inH;
    S[AE] = S[LV] = inT;
    const e0 = 0.55 * inB + 0.30 * inM + 0.15 * inH;
    S[EM] = S[ES] = e0; S[HM] = S[HS] = inH; S[TM] = S[TS] = inT;
    S[PBASS] = inB;
    S[CK] = kPul; S[CS] = sPul; S[CH] = hPul;       // a pulse already in flight is not a new hit
    S[KREAD] = kPul;
    S[BACK] = 1e3;
  } else {
    S[ON] += (onT - S[ON]) * (1 - Math.exp(-h / (onT > S[ON] ? 0.12 : 0.2)));
    if (S[ON] > 0.9995) S[ON] = 1; else if (S[ON] < 0.0005) S[ON] = 0;
  }
  const on = S[ON], idle = 1 - on;
  u = (idle - 0.55) / 0.40; u = u > 0 ? (u < 1 ? u : 1) : 0;
  const idleW = u * u * (3 - 2 * u);

  // ── 4 · bands ────────────────────────────────────────────────────────────
  const kAtt = 1 - Math.exp(-h / ATT), kRel = 1 - Math.exp(-h / REL);
  const kFast = 1 - Math.exp(-h / 0.04), kNorm = 1 - Math.exp(-h / NORM_T);
  let x, lo, hi, rg;
  x = S[AB]; x += (inB - x) * (inB > x ? kAtt : kRel); S[AB] = x;
  lo = S[LOB]; hi = S[HIB];
  hi += (x - hi) * (x > hi ? kFast : kNorm); lo += (x - lo) * (x < lo ? kFast : kNorm);
  S[LOB] = lo; S[HIB] = hi; rg = hi - lo;
  v = (x - lo) / (rg > NORM_FLOOR ? rg : NORM_FLOOR);
  const aB = x, nB = v > 0 ? (v < 1 ? v : 1) : 0;
  x = S[AM]; x += (inM - x) * (inM > x ? kAtt : kRel); S[AM] = x;
  lo = S[LOM]; hi = S[HIM];
  hi += (x - hi) * (x > hi ? kFast : kNorm); lo += (x - lo) * (x < lo ? kFast : kNorm);
  S[LOM] = lo; S[HIM] = hi; rg = hi - lo;
  v = (x - lo) / (rg > NORM_FLOOR ? rg : NORM_FLOOR);
  const aM = x, nM = v > 0 ? (v < 1 ? v : 1) : 0;
  x = S[AH]; x += (inH - x) * (inH > x ? kAtt : kRel); S[AH] = x;
  lo = S[LOH]; hi = S[HIH];
  hi += (x - hi) * (x > hi ? kFast : kNorm); lo += (x - lo) * (x < lo ? kFast : kNorm);
  S[LOH] = lo; S[HIH] = hi; rg = hi - lo;
  v = (x - lo) / (rg > NORM_FLOOR ? rg : NORM_FLOOR);
  const aH = x, nH = v > 0 ? (v < 1 ? v : 1) : 0;
  x = S[AE]; x += (inT - x) * (inT > x ? 1 - Math.exp(-h / 0.03) : 1 - Math.exp(-h / 0.25)); S[AE] = x;
  const aE = x;

  // slow followers for the structure signals (on the raw inputs)
  // (they start as plain running means, so a cold start mid-song is not a "step up")
  const kInit = now > 0 ? h / now : 1;
  let kMed = 1 - Math.exp(-h / 0.7), kSlow = 1 - Math.exp(-h / 5);
  if (kMed < kInit) kMed = kInit;
  if (kSlow < kInit) kSlow = kInit;
  const eW = 0.55 * inB + 0.30 * inM + 0.15 * inH;          // bass-weighted energy
  S[EM] += (eW - S[EM]) * kMed; S[ES] += (eW - S[ES]) * kSlow;
  S[HM] += (inH - S[HM]) * kMed; S[HS] += (inH - S[HS]) * kSlow;
  S[TM] += (inT - S[TM]) * kMed; S[TS] += (inT - S[TS]) * kSlow;

  // ── 5 · transients ───────────────────────────────────────────────────────
  // How fast do the pulses decay? (0.001^t in the app; learnt, so the age of a
  // hit seen only by its pulse can be read off whatever feeds us.)
  // (Learnt from the pulse as it was read on two steps running: what hit() remembers of it is no reading.)
  const pp0 = S[KREAD];
  S[KREAD] = kPul;
  if (h > 0 && pp0 > 0.04 && kPul > 0.004 && kPul <= pp0) {
    const dk = Math.exp(-h / 6);
    S[LAMN] = S[LAMN] * dk + Math.log(pp0 / kPul); S[LAMD] = S[LAMD] * dk + h;
  }
  let lam = S[LAMN] / S[LAMD];
  lam = lam > 1.5 ? (lam < 14 ? lam : 14) : 1.5;
  S[LAM] = lam;
  // When `active` is seen: in the app the fire was on the latest 60 Hz tick; a
  // host that computes audio per frame put it anywhere in the step. Which one
  // feeds us shows in how many hits arrive without their `active` at low fps.
  const tick = h < 1 / 60 ? h : 1 / 60;
  u = (S[FRISE] - 0.08) / 0.22; u = u > 0 ? (u < 1 ? u : 1) : 0;
  const tickW = u * u * (3 - 2 * u);                  // 1: hits are timed to a 60 Hz tick, 0: to a whole step
  S[AGES] = 0.5 * (h + (tick - h) * tickW);
  S[CK + 5] = kPul; S[CS + 5] = sPul; S[CH + 5] = hPul;
  hit(S, CK, kAct); hit(S, CS, sAct); hit(S, CH, hAct);
  const kAge = S[CK + 7], sAge = S[CS + 7], hAge = S[CH + 7];
  if (h > 0.025) {
    if (kAge >= 0) S[FRISE] += ((kAct ? 0 : 1) - S[FRISE]) * 0.15;
    if (sAge >= 0) S[FRISE] += ((sAct ? 0 : 1) - S[FRISE]) * 0.15;
    if (hAge >= 0) S[FRISE] += ((hAct ? 0 : 1) - S[FRISE]) * 0.15;
  }

  // what rose in the bass band during this step, spread over the 12.5 ms bins the step covers
  const fl = inB > S[PBASS] ? inB - S[PBASS] : 0;
  S[PBASS] = inB;
  {
    const k1 = Math.floor(now / FDT);
    let k0 = S[FBIN], nb = k1 - k0;
    if (nb > 0) {
      if (nb >= NF) { for (let i = 0; i < NF; i++) FL[i] = 0; nb = 1; k0 = k1 - 1; S[FCNT] = 0; }
      const add = fl / nb;
      for (let k = k0 + 1; k <= k1; k++) FL[k & FMASK] = add;
      S[FCNT] = S[FCNT] + nb < NF ? S[FCNT] + nb : NF;
      S[FBIN] = k1;
    } else FL[k1 & FMASK] += fl;
  }

  // ── 6 · tempo ────────────────────────────────────────────────────────────
  let P = S[PER], ph = S[PH], cnt = S[CNT], perr = S[PERR], conf = S[CONF];
  // the grid runs on; a pending correction is paid off as a bounded change of speed
  const adv = h / P;
  let corr = 0;
  if (perr !== 0) {
    corr = perr * (1 - Math.exp(-h / SLEW_T));
    if (corr > SLEW_UP * adv) corr = SLEW_UP * adv; else if (corr < -SLEW_DN * adv) corr = -SLEW_DN * adv;
    perr -= corr;
  }
  const moved = adv + corr;
  ph += moved;
  let wraps = 0;
  if (ph >= 1) { wraps = Math.floor(ph); ph -= wraps; cnt += wraps; }

  // a change of octave waits for a beat boundary, where both grids read 0
  if (wraps > 0 && S[OCTREQ] !== 0) {
    const odd = cnt - 2 * Math.floor(cnt / 2), c0 = cnt;
    if (S[OCTREQ] > 0) {
      // twice as fast: the beat that starts now stays where it is
      P *= 0.5; ph *= 2; perr *= 2;
      if (ph >= 1) { ph -= 1; cnt += 1; wraps += 1; }
      const hn = S[HN] | 0;
      for (let i = 0; i < hn; i++) hQ[i] = c0 + 2 * (hQ[i] - c0);
      const sg = odd ? -1 : 1;
      S[HAR] = S[HBR] * sg; S[HAI] = S[HBI] * sg; S[HBR] = S[HCR]; S[HBI] = S[HCI]; S[HCR] = 0; S[HCI] = 0;
      S[OCTREQ] = 0; S[OCTUP] = 0; S[OCTDN] = 0; S[MINIV] = 1e6; S[SNI] = 0; S[SNH] = 0;
    } else if (S[OCTREQ] < -1 || (S[HAR] >= 0) === (odd === 0)) {
      // half as fast, on a beat that carries the bump
      P *= 2; ph *= 0.5; perr *= 0.5;
      const hn = S[HN] | 0;
      for (let i = 0; i < hn; i++) hQ[i] = c0 + 0.5 * (hQ[i] - c0);
      const sg = odd ? -1 : 1;
      S[HCR] = S[HBR]; S[HCI] = S[HBI]; S[HBR] = S[HAR] * sg; S[HBI] = S[HAI] * sg; S[HAR] = 0; S[HAI] = 0;
      S[OCTREQ] = 0; S[OCTUP] = 0; S[OCTDN] = 0; S[MINIV] = 1e6; S[SNI] = 0; S[SNH] = 0;
    }
  }

  let gapB = 0, anchor = false, onBeatKick = false, kickBeat = 0;
  const realKick = kAge >= 0;
  if (realKick) {
    const tk = now - kAge;
    const gap = tk - S[LASTK];
    S[LASTK] = tk;
    gapB = gap / P;
    // a kick exactly one (shortest ever) interval after the last is probably the cooldown talking
    let w = 1;
    if (gap < 4) {
      let mi = S[MINIV] * 1.012;
      if (gap < mi) mi = gap;
      S[MINIV] = mi;
      if (gap <= mi * 1.07 && gap < PIN_MAX) w = PIN_W;
    }
    let kn = S[KN] | 0;
    if (kn < NIND) kn++;
    for (let i = kn - 1; i > 0; i--) { kT[i] = kT[i - 1]; kW[i] = kW[i - 1]; }
    kT[0] = tk; kW[0] = w;
    while (kn > 1 && tk - kT[kn - 1] > IND_SPAN) kn--;
    S[KN] = kn;

    const posE = cnt + ph - kAge / P + perr;      // where the grid (corrected) has this kick
    let cand = 0, candS = 0, curS = 0, octave = false;
    if (kn >= 2) {
      // timing slack: the detector's lateness, plus how finely a hit can be placed at all
      const ha = S[HAVG];
      S[A_SIGT] = SIG_T + 0.3 * (ha + ((ha < 1 / 60 ? ha : 1 / 60) - ha) * tickW);
      S[A_PCUR] = P;
      S[A_PMIN] = kn >= 4 && tk - kT[kn - 1] >= TOP_SPAN ? P_MIN : P_MIN * TOP_SLACK;
      induce(kT, kW, kn, S, FL);
      cand = S[R0]; candS = S[R1]; curS = S[R2];
      // A tempo and its double are one family as far as the bass goes, but their two lags are never
      // exactly the same and the correlation is not smooth in the lag: left alone, that noise alone
      // would flip the octave back and forth. Between those two only the kicks are compared.
      octave = (cand > P * 1.92 && cand < P * 2.08) || (cand > P * 0.48 && cand < P * 0.52);
      if (octave) curS = curS / S[R6] * S[R5];
    }
    let hn = S[HN] | 0;
    let adopt = false, seat = false, accepted = false;
    let q = Math.round(posE);
    if (conf >= C_TRACK && hn > 0) {
      let tol = TOL_INT;
      if (gapB <= GAP_RE) { q = Math.round(posE * 2) * 0.5; if (q !== Math.floor(q)) tol = TOL_HALF; }
      const r = posE - q;
      if (r <= tol && r >= -tol) {
        accepted = true;
        S[MISS] = 0;
        if (q === Math.floor(q)) { conf += 0.25; onBeatKick = true; if (S[HELD] < 16) S[HELD] += 1; }
        else conf += 0.12;
      } else if (gapB > GAP_RE) {
        seat = true;                               // the grid drifted through the break
        conf = conf * 0.7 > 0.3 ? conf * 0.7 : 0.3;
      } else {
        S[MISS] += 1; conf -= 0.15;
      }
      if (cand > 0) {
        const far = cand > P * 1.035 || cand < P * 0.965;
        if (far && kn >= 4 && candS > curS + CHAL_MARGIN) S[CHAL] += 1; else S[CHAL] = 0;
        // a slower rival that sits exactly on the shortest interval the detector has
        // ever produced is probably its cooldown, not the music: it has to insist
        const mi = S[MINIV];
        const pinned = cand > P && cand > mi * 0.97 && cand < mi * 1.03 && mi < PIN_MAX;
        // the same rival, a little better kick after kick, adds up (sparse syncopated kicks never
        // give a wrong tempo away by much). Not between a tempo and its double: the bass decides that.
        if (far && kn >= 4 && !octave && !pinned && candS > curS + CHAL_MIN && cand > S[CHALP] * 0.97 && cand < S[CHALP] * 1.03) {
          S[CHALN] += 1; S[CHALS] += candS - curS;
        } else if (far && kn >= 4 && !octave && !pinned && candS > curS + CHAL_MIN) { S[CHALN] = 1; S[CHALS] = candS - curS; }
        else { S[CHALN] = 0; S[CHALS] = 0; }
        S[CHALP] = cand;
        if (far && (S[CHAL] >= (pinned ? 6 : 2) || (S[CHALN] >= 3 && S[CHALS] >= CHAL_SUM) || (S[MISS] >= 2 && candS > curS))) adopt = true;
        else if (!far && S[MISS] >= 3) seat = true;
      }
    } else if (cand > 0 && candS > 0.3) adopt = true;
    else seat = true;

    if (adopt) {
      // a new tempo: number the recent kicks against it, the newest on a beat
      // (or on the "and", if that is where most of the others then fall)
      P = cand;
      let nInt = 0, nHalf = 0;
      for (let i = 1; i < kn; i++) {
        const xb = (tk - kT[i]) / P, qb = Math.round(xb * 2) * 0.5, rb = xb - qb;
        if (rb < 0.2 && rb > -0.2) { if (qb === Math.floor(qb)) nInt += kW[i]; else nHalf += kW[i]; }
      }
      const pk = cnt + ph - kAge / P;
      const q0 = nHalf > nInt ? Math.round(pk - 0.5) + 0.5 : Math.round(pk);
      hn = 0;
      for (let i = 0; i < kn && hn < NHIST; i++) {
        const xb = (tk - kT[i]) / P, qb = Math.round(xb * 2) * 0.5, rb = xb - qb;
        if (rb < 0.2 && rb > -0.2) { hT[hn] = kT[i]; hQ[hn] = q0 - qb; hW[hn] = kW[i]; hn++; }
      }
      S[MISS] = 0; S[CHAL] = 0; S[CHALN] = 0; S[CHALS] = 0; S[HELD] = 0;
      conf = conf * 0.8 > 0.3 ? conf * 0.8 : 0.3;
      onBeatKick = q0 === Math.floor(q0);
      S[OCTREQ] = 0; S[OCTUP] = 0; S[OCTDN] = 0; S[SNI] = 0; S[SNH] = 0;
      S[HAR] = S[HAI] = S[HBR] = S[HBI] = S[HCR] = S[HCI] = S[HSUM] = 0;
    } else if (seat) {
      // keep the tempo, put this kick on a beat
      q = Math.round(posE);
      hT[0] = tk; hQ[0] = q; hW[0] = 1; hn = 1;
      S[MISS] = 0;
      onBeatKick = true;
    } else if (accepted) {
      if (hn < NHIST) hn++;
      for (let i = hn - 1; i > 0; i--) { hT[i] = hT[i - 1]; hQ[i] = hQ[i - 1]; hW[i] = hW[i - 1]; }
      hT[0] = tk; hQ[0] = q; hW[0] = w;
      while (hn > 2 && hQ[0] - hQ[hn - 1] > 48) hn--;
      // the beat belongs where most kicks are: when most of the recent ones sit
      // on the "and", the grid is half a beat out
      if (hn >= 4) {
        let nInt = 0, nHalf = 0;
        for (let i = 0; i < hn; i++) {
          if (hQ[0] - hQ[i] > 24) break;
          if (hQ[i] === Math.floor(hQ[i])) nInt++; else nHalf++;
        }
        // … and when the kicks are split between the two (two-step: 1 and 3&), where the snares are
        if (nHalf > HALF_SHARE * (nInt + nHalf)
          || (nHalf >= SPLIT_SHARE * (nInt + nHalf) && S[SNH] > SN_MIN && S[SNH] > SN_RATIO * S[SNI])) {
          for (let i = 0; i < hn; i++) hQ[i] += 0.5;
          onBeatKick = hQ[0] === Math.floor(hQ[0]);
          const sw = S[SNI]; S[SNI] = S[SNH]; S[SNH] = sw;
        }
      }
    }
    S[HN] = hn;
    if (adopt || seat || accepted) {
      S[A_P0] = P;
      u = (S[HELD] - 4) / 8; u = u > 0 ? (u < 1 ? u : 1) : 0;
      S[A_LAM] = PRIOR * u;
      fitGrid(hT, hQ, hW, hn, S);
      const sl = S[R0];
      if (hn >= 2 && sl > P * 0.9 && sl < P * 1.1) P = sl;
      if (P < P_MIN / 1.1) P = P_MIN / 1.1; else if (P > P_MAX / 0.9) P = P_MAX / 0.9;
      let e = hQ[0] + (now - S[R1]) / P - (cnt + ph);
      if (e > 0.5) e = 0.5; else if (e < -0.5) e = -0.5;
      perr = e;
      kickBeat = Math.round(cnt + ph + perr - kAge / P);
      // wandered out of the range: fold at the next beat
      if (P < P_MIN * TOP_FOLD || (P < P_MIN * TOP_HELD && hn >= 4 && tk - hT[hn - 1] >= TOP_SPAN)) S[OCTREQ] = -2;
      else if (P > P_MAX * 1.03) S[OCTREQ] = 1;
      if (onBeatKick) S[GM] += (1 - S[GM]) * 0.15;
      // the first kick after a long break starts a phrase
      if (onBeatKick && gapB >= 8) anchor = true;
    }
    if (conf > 1) conf = 1; else if (conf < 0) conf = 0;
  }

  const sinceK = now - S[LASTK];
  const bsk = sinceK / P;                           // beats since the last real kick
  if (bsk > 2.5) conf *= Math.exp(-h / (CONF_BEATS * P));
  if (bsk > 4) S[GM] *= Math.exp(-h / 24);

  // idle: the clock relaxes to its own gentle tempo and forgets the music
  if (idleW > 0) {
    P += (P_IDLE - P) * (1 - Math.exp(-h / IDLE_RELAX)) * idleW;
    conf *= Math.exp(-h * idleW / 1.5);
    if (idleW > 0.9) { S[HN] = 0; S[KN] = 0; S[OCTREQ] = 0; S[MINIV] = 1e6; S[HELD] = 0; S[SNI] = 0; S[SNH] = 0; }
    S[IDLEB] += moved;
  } else S[IDLEB] = 0;

  // which octave? bumps of the bass band against the grid: once per two beats (A),
  // once per beat (B), twice per beat (C)
  {
    const dk = Math.exp(-h / OCT_T);
    const a = PI * (cnt - 2 * Math.floor(cnt / 2) + ph);          // half the beat angle, kept small
    const ca = Math.cos(a), sa = Math.sin(a);
    const cb = ca * ca - sa * sa, sb = 2 * ca * sa;               // beat angle
    const cc = cb * cb - sb * sb, sc = 2 * cb * sb;               // twice the beat angle
    S[HAR] = S[HAR] * dk + fl * ca; S[HAI] = S[HAI] * dk + fl * sa;
    S[HBR] = S[HBR] * dk + fl * cb; S[HBI] = S[HBI] * dk + fl * sb;
    S[HCR] = S[HCR] * dk + fl * cc; S[HCI] = S[HCI] * dk + fl * sc;
    const sum = S[HSUM] = S[HSUM] * dk + fl;
    if (sum > 0.15 && conf > 0.5 && on > 0.5 && S[OCTREQ] === 0) {
      const mA = Math.sqrt(S[HAR] * S[HAR] + S[HAI] * S[HAI]) / sum;
      const mB = Math.sqrt(S[HBR] * S[HBR] + S[HBI] * S[HBI]) / sum;
      const mC = Math.sqrt(S[HCR] * S[HCR] + S[HCI] * S[HCI]) / sum;
      if (P * 0.5 >= P_MIN * TOP_UP && mC > 0.30 && mB < 0.40 * mC) S[OCTUP] += h;
      else S[OCTUP] -= S[OCTUP] < 2 * h ? S[OCTUP] : 2 * h;
      if (P * 2 <= P_MAX * 1.03 && mB > 0.30 && mA > 0.75 * mB) S[OCTDN] += h;
      else S[OCTDN] -= S[OCTDN] < 2 * h ? S[OCTDN] : 2 * h;
      if (S[OCTUP] > 2.5) S[OCTREQ] = 1; else if (S[OCTDN] > 4) S[OCTREQ] = -1;
    } else if (S[OCTREQ] === 0) { S[OCTUP] = 0; S[OCTDN] = 0; }
  }

  S[PER] = P; S[PH] = ph; S[CNT] = cnt; S[PERR] = perr; S[CONF] = conf;

  // ── 7 · structure ────────────────────────────────────────────────────────
  u = (bsk - 2.2) / 2.3; u = u > 0 ? (u < 1 ? u : 1) : 0;
  const kickAway = u * u * (3 - 2 * u);
  const trendH = (S[HM] - S[HS]) / (S[HS] + 0.08), trendT = (S[TM] - S[TS]) / (S[TS] + 0.08);
  v = (trendH > trendT * 1.3 ? trendH : trendT * 1.3) / 0.5;
  const climb = v > 0 ? (v < 1 ? v : 1) : 0;
  u = ((S[TS] - S[TM]) / (S[TS] + 0.02) - 0.25) / 0.35; u = u > 0 ? (u < 1 ? u : 1) : 0;
  const fall = u * u * (3 - 2 * u);
  u = (bsk - 3) / 13; u = u > 0 ? (u < 1 ? u : 1) : 0;
  const sustain = u * u * (3 - 2 * u);
  v = 0.12 + 0.33 * sustain + 0.70 * climb;
  let buildT = on * S[GM] * kickAway * (1 - 0.8 * fall) * (v < 1 ? v : 1);
  // idle has its own slow swell, so "a drop" still happens now and then with the sound off
  let vDrop = false;
  if (idleW > 0 && IDLE_DROP_BEATS > 0) {
    const vp = S[IDLEB] / IDLE_DROP_BEATS;
    u = (vp - 0.72) / 0.265; u = u > 0 ? (u < 1 ? u : 1) : 0;
    const vb = 0.4 * idleW * u * u * (3 - 2 * u);
    if (vb > buildT) buildT = vb;
    if (vp >= 1 && wraps > 0) { vDrop = true; S[IDLEB] = 0; }
  }
  S[BUILD] += (buildT - S[BUILD]) * (1 - Math.exp(-h / (buildT > S[BUILD] ? 1.2 : 0.35)));
  const build = S[BUILD];
  let bhold = S[BHOLD] - h / 1.5;
  if (build > bhold) bhold = build;

  // A real kick is a drop if it ends a build, lands on a sharp step up in
  // (bass-weighted) energy, or is the first thing out of a silence.
  if (S[EM] > STEP_RATIO * (S[ES] + 0.03) && S[EM] - S[ES] > 0.10 && on > 0.5) S[STEPT] = 0.8;
  else if (S[STEPT] > 0) S[STEPT] -= h;
  let drop = false, dropAmp = 0;
  let refr = P * 8;
  if (refr < DROP_REFR) refr = DROP_REFR;
  if (realKick && present && now - S[DROPT] > refr && now > 1.5) {
    if (S[BACK] < 0.35 || (gapB >= 3 && bhold >= DROP_BUILD) || S[STEPT] > 0) { drop = true; dropAmp = 1; }
  }
  if (vDrop && !drop) { drop = true; dropAmp = 0.5 * idleW; }
  S[DENV] *= Math.exp(-h / DROP_T);
  if (drop) {
    if (dropAmp > S[DENV]) S[DENV] = dropAmp;
    if (dropAmp === 1) { S[DROPT] = now; S[STEPT] = 0; bhold = 0; anchor = true; }
  }
  S[BHOLD] = bhold;

  v = (S[TM] - S[TS]) / (S[TS] + 0.05) / 0.5;
  const swell = v > 0 ? (v < 1 ? v : 1) : 0;
  u = (bsk - 2.5) / 3.5; u = u > 0 ? (u < 1 ? u : 1) : 0;
  const away = u * u * (3 - 2 * u);
  u = (aE - 0.4) / 0.4; u = u > 0 ? (u < 1 ? u : 1) : 0;
  const loud = u * u * (3 - 2 * u);
  const calmT = idle * (1 - 0.5 * build) + on * away * (1 - build) * (1 - 0.45 * loud) * (1 - 0.35 * swell);
  S[CALM] += (calmT - S[CALM]) * (S[PRIMED] !== 0 ? 1 - Math.exp(-h / 0.9) : 1);

  // bar / phrase: beat numbers plus an offset that slides (never jumps) so a
  // drop, or the first kick after a long break, becomes beat 1 of a phrase
  if (anchor) {
    let dl = -(kickBeat + S[GOFF]) / 16;
    dl = 16 * (dl - Math.floor(dl));
    S[GOFFT] = S[GOFF] + (dl / 0.75 <= (16 - dl) / 0.6 ? dl : dl - 16);
  }
  const gd = S[GOFFT] - S[GOFF];
  if (gd !== 0) {
    let sp = gd > 0 ? 0.75 * moved : -0.6 * moved;
    if (gd > 0 ? sp > gd : sp < gd) sp = gd;
    S[GOFF] += sp;
  }
  const barPos = cnt + ph + S[GOFF];
  const nb = Math.floor(barPos / 4), np = Math.floor(barPos / 16);
  const dBar = S[PRIMED] !== 0 && nb > S[NBAR] ? nb - S[NBAR] : 0;
  const dPhr = S[PRIMED] !== 0 && np > S[NPHR] ? np - S[NPHR] : 0;
  S[NBAR] = nb; S[NPHR] = np;

  // ── kicks: real, or the idle clock's own on each beat ────────────────────
  let kick = false, kAmp = 0, kAg = 0;
  if (realKick) {
    kick = true; kAg = kAge;
    kAmp = kPul > 0 ? (kAct ? kPul : S[CK + 4]) : 1;
    if (kAmp > 1) kAmp = 1;
  } else if (wraps > 0 && idleW > 0.02) {
    const bi = Math.floor(barPos) - 4 * nb;
    kick = true;
    kAg = moved > 0 ? h * ph / moved : 0;                   // when in this step the boundary was crossed
    if (kAg > h) kAg = h;
    kAmp = IDLE_KICK * idleW * (bi === 0 ? 1 : bi === 2 ? 0.75 : 0.5);
  }
  let env = S[CK + 3] * Math.exp(-h / KICK_T);
  if (kick) {
    v = kAmp * Math.exp(-kAg / KICK_T);
    if (v > env) env = v;
    for (let i = NRING - 1; i > 0; i--) { ringT[i] = ringT[i - 1]; o.kickAmps[i] = o.kickAmps[i - 1]; }
    ringT[0] = now - kAg; o.kickAmps[0] = kAmp;
    S[KAMP] = kAmp;
    o.kickCount += 1;
  }
  S[CK + 3] = env;
  let senv = S[CS + 3] * Math.exp(-h / SNARE_T);
  if (sAge >= 0) {
    v = sPul > 0 ? (sAct ? sPul : S[CS + 4]) : 1;
    if (v > 1) v = 1;
    v *= Math.exp(-sAge / SNARE_T);
    if (v > senv) senv = v;
    o.snareCount += 1;
    // on a beat or on an "and" of the grid as it stands? (only ever used to settle a tie between the kicks)
    S[SNI] *= 0.92; S[SNH] *= 0.92;
    if (conf >= 0.5) {
      const ps = cnt + ph + perr - sAge / P, qs = Math.round(ps * 2) * 0.5, rs = ps - qs;
      if (rs < TOL_INT && rs > -TOL_INT) { if (qs === Math.floor(qs)) S[SNI] += 1; else S[SNH] += 1; }
    }
  }
  S[CS + 3] = senv;
  let henv = S[CH + 3] * Math.exp(-h / HAT_T);
  if (hAge >= 0) {
    v = hPul > 0 ? (hAct ? hPul : S[CH + 4]) : 1;
    if (v > 1) v = 1;
    v *= Math.exp(-hAge / HAT_T);
    if (v > henv) henv = v;
    o.hatCount += 1;
  }
  S[CH + 3] = henv;

  // ── 8 · spectrum ─────────────────────────────────────────────────────────
  const kSa = 1 - Math.exp(-h / SPEC_ATT), kSr = 1 - Math.exp(-h / SPEC_REL);
  const first = S[PRIMED] === 0;
  if (hasSpec) {
    if (S[EDGEN] !== nSpec) {
      // NSPEC log-spaced bands over bins 2 .. 0.7 n (above that the analyser is mostly empty)
      let top = 0.7 * nSpec;
      if (top > nSpec - 1) top = nSpec - 1;
      if (top < 2.5) top = 2.5;
      const ratio = top / 2;
      for (let i = 0; i <= NSPEC; i++) edges[i] = 2 * Math.pow(ratio, i / NSPEC);
      S[EDGEN] = nSpec;
    }
    // bytes (the analyser's 0..255) or plain levels: told off the array that came this step, never remembered
    // (the source may change under us). A bin that is not a finite number is an empty one.
    const sk = spec.BYTES_PER_ELEMENT === 1 ? 1 / 255 : 1, last = nSpec - 1;
    for (let i = 0; i < NSPEC; i++) {
      const e0 = edges[i], e1 = edges[i + 1];
      // the loudest of: the curve at both edges (interpolated) and every whole bin between
      let j = e0 | 0, f = e0 - j;
      let a = spec[j < last ? j : last], b = spec[j + 1 < last ? j + 1 : last];
      if (typeof a !== 'number' || a - a !== 0) a = 0;
      if (typeof b !== 'number' || b - b !== 0) b = 0;
      let y = a + (b - a) * f;
      const j1 = e1 | 0;
      f = e1 - j1;
      a = spec[j1 < last ? j1 : last]; b = spec[j1 + 1 < last ? j1 + 1 : last];
      if (typeof a !== 'number' || a - a !== 0) a = 0;
      if (typeof b !== 'number' || b - b !== 0) b = 0;
      const y1 = a + (b - a) * f;
      if (y1 > y) y = y1;
      for (j = j + 1; j <= j1 && j <= last; j++) { a = spec[j]; if (typeof a === 'number' && a > y && a < Infinity) y = a; }
      y *= sk;
      y = y > 0 ? (y < 1 ? y : 1) : 0;
      let r = specR[i];
      r += (y - r) * (y > r ? kSa : kSr);
      if (first) { r = y; specLo[i] = y; specHi[i] = y; }
      specR[i] = r;
    }
  } else {
    for (let i = 0; i < NSPEC; i++) specR[i] -= specR[i] * kSr;
  }
  for (let i = 0; i < NSPEC; i++) {
    const r = specR[i];
    let l = specLo[i], g = specHi[i];
    g += (r - g) * (r > g ? kFast : kNorm); l += (r - l) * (r < l ? kFast : kNorm);
    specLo[i] = l; specHi[i] = g;
    rg = g - l;
    v = (r - l) / (rg > NORM_FLOOR ? rg : NORM_FLOOR);
    v = v > 0 ? (v < 1 ? v : 1) : 0;
    if (idle > 0) {
      // idle: a slow swell drifting across the bands, a soft bump at the low end on each virtual kick
      const xx = i / (NSPEC - 1);
      // (it stands at 0.3: the worlds take the length of a spike or a mane from it, and are drawn for that)
      const sy = 0.30 + 0.16 * Math.sin(now * 0.31 + xx * 5.0) + 0.10 * Math.sin(now * 0.83 - xx * 11.0)
        + 0.30 * env * (1 - xx) * (1 - xx) * (1 - xx);
      const sn = sy * 0.9;
      o.spec[i] = on * r + idle * sy;
      o.specN[i] = on * v + idle * (sn < 1 ? sn : 1);
    } else { o.spec[i] = r; o.specN[i] = v; }
  }

  // ── 9 · out ──────────────────────────────────────────────────────────────
  o.dt = h;
  o.on = on; o.idle = idle;
  let energy = aE;
  if (idle > 0) {
    const br = 0.5 + 0.5 * Math.sin(now * 0.42);
    const m2 = Math.sin(now * 0.27 + 1.3), h2 = Math.sin(now * 0.61 + 2.1);
    const iB = 0.14 + 0.10 * br, iM = 0.12 + 0.04 * m2, iH = 0.08 + 0.03 * h2;
    o.bass = on * aB + idle * iB; o.mids = on * aM + idle * iM; o.highs = on * aH + idle * iH;
    o.bassN = on * nB + idle * (0.20 + 0.18 * br); o.midsN = on * nM + idle * (0.20 + 0.10 * m2); o.highsN = on * nH + idle * (0.15 + 0.08 * h2);
    energy = on * aE + idle * (iB + iM + iH) / 3;
  } else {
    o.bass = aB; o.mids = aM; o.highs = aH; o.bassN = nB; o.midsN = nM; o.highsN = nH;
  }
  o.energy = energy;
  let kLv = 1 - Math.exp(-h / LEVEL_T);
  if (kLv < kInit) kLv = kInit;
  S[LV] += (energy - S[LV]) * kLv;
  o.level = S[LV];
  o.kick = kick; o.snare = sAge >= 0; o.hat = hAge >= 0;
  o.kickEnv = env; o.snareEnv = senv; o.hatEnv = henv; o.kickAmp = S[KAMP];
  S[BPMS] += (60 / P - S[BPMS]) * (S[PRIMED] !== 0 ? 1 - Math.exp(-h / 0.2) : 1);
  o.bpm = S[BPMS]; o.period = P;
  o.beatConf = conf; o.beatPhase = ph; o.beatCount = cnt; o.beat = wraps > 0;
  const bq = barPos * 0.25, pq = barPos * 0.0625;
  o.barPhase = bq - nb; o.phrasePhase = pq - np;
  o.bar += dBar; o.phrase += dPhr;
  o.beatInBar = Math.floor(barPos) - 4 * nb;
  o.build = build; o.drop = drop; o.dropEnv = S[DENV]; o.calm = S[CALM];
  if (drop) o.dropCount += 1;
  for (let i = 0; i < NRING; i++) { const a = now - ringT[i]; o.kicks[i] = a < 30 ? a : 30; }
  S[PRIMED] = 1;
  return o;
}

/**
 * @param {Partial<typeof DEFAULTS>} [opts]
 * @returns {{ o: object, step: (audio: object, dt: number, t?: number) => object, reset: () => void, opts: object }}
 */
export function makeBrain(opts) {
  const C = Object.assign({}, DEFAULTS, opts || {});
  // options are taken at their word only where that cannot break anything
  for (const k in DEFAULTS) if (typeof C[k] !== 'number' || C[k] - C[k] !== 0) C[k] = DEFAULTS[k];
  for (const k of ['fade', 'attack', 'release', 'normT', 'levelT', 'kickT', 'snareT', 'hatT', 'dropT', 'specAttack', 'specRelease']) if (!(C[k] >= 1e-3)) C[k] = 1e-3;
  for (const k of ['rmsOn', 'hold', 'normFloor', 'kickRefr', 'snareRefr', 'hatRefr', 'dropRefr', 'dropBuild', 'idleKick', 'idleDropBeats']) if (!(C[k] >= 0)) C[k] = 0;
  if (C.idleKick > 1) C.idleKick = 1;
  if (!(C.bpmMin >= 20 && C.bpmMin <= 300)) C.bpmMin = DEFAULTS.bpmMin;
  // an octave has to fit between the two, with room to spare, or a tempo could have nowhere to go
  if (!(C.bpmMax >= C.bpmMin * 2.1 && C.bpmMax <= 1000)) C.bpmMax = C.bpmMin * (DEFAULTS.bpmMax / DEFAULTS.bpmMin);
  C.idleBpm = Math.min(C.bpmMax, Math.max(C.bpmMin, C.idleBpm));
  const P_MIN = 60 / C.bpmMax, P_MAX = 60 / C.bpmMin;
  const P_IDLE = 60 / C.idleBpm;
  const RMS_ON = C.rmsOn, HOLD = C.hold, FADE = C.fade;
  const ATT = C.attack, REL = C.release, NORM_T = C.normT, NORM_FLOOR = C.normFloor, LEVEL_T = C.levelT;
  const KICK_T = C.kickT, SNARE_T = C.snareT, HAT_T = C.hatT;
  const KICK_REFR = C.kickRefr, SNARE_REFR = C.snareRefr, HAT_REFR = C.hatRefr;
  const DROP_T = C.dropT, DROP_REFR = C.dropRefr, DROP_BUILD = C.dropBuild, STEP_RATIO = C.stepRatio;
  const IDLE_KICK = C.idleKick, IDLE_DROP_BEATS = C.idleDropBeats;
  const SPEC_ATT = C.specAttack, SPEC_REL = C.specRelease;

  const S = new Float64Array(NSTATE);
  const kT = new Float64Array(NIND), kW = new Float64Array(NIND);          // recent kicks (tempo induction)
  const hT = new Float64Array(NHIST), hQ = new Float64Array(NHIST), hW = new Float64Array(NHIST);   // labelled kicks (grid fit)
  const ringT = new Float64Array(NRING);                                    // times of the last kicks, virtual ones included
  const FL = new Float32Array(NF + 2 * NAC);                                // what rose in the bass band, in 12.5 ms bins (a ring of NF), then scorePeriod()'s memory
  const edges = new Float32Array(NSPEC + 1);
  const specR = new Float32Array(NSPEC), specLo = new Float32Array(NSPEC), specHi = new Float32Array(NSPEC);

  // (every number starts as a fraction, so these stay plain doubles to the engine; reset() gives them their values)
  const o = {
    dt: 0.5,
    on: 0.5, idle: 0.5,
    bass: 0.5, mids: 0.5, highs: 0.5, bassN: 0.5, midsN: 0.5, highsN: 0.5, energy: 0.5, level: 0.5,
    kick: false, snare: false, hat: false,
    kickEnv: 0.5, snareEnv: 0.5, hatEnv: 0.5, kickAmp: 0.5,
    kickCount: 0.5, snareCount: 0.5, hatCount: 0.5,
    bpm: 0.5, period: 0.5, beatConf: 0.5, beatPhase: 0.5, beatCount: 0.5, beat: false,
    barPhase: 0.5, bar: 0.5, beatInBar: 0.5, phrasePhase: 0.5, phrase: 0.5,
    build: 0.5, drop: false, dropEnv: 0.5, dropCount: 0.5, calm: 0.5,
    spec: new Float32Array(NSPEC), specN: new Float32Array(NSPEC),
    kicks: new Float32Array(NRING), kickAmps: new Float32Array(NRING),
  };

  function reset() {
    S.fill(0); kT.fill(0); kW.fill(0); hT.fill(0); hQ.fill(0); hW.fill(0);
    specR.fill(0); specLo.fill(0); specHi.fill(0); edges.fill(0);
    ringT.fill(-1e6);
    S[PER] = P_IDLE; S[BPMS] = 60 / P_IDLE;
    S[LASTK] = -1e6; S[DROPT] = -1e6; S[MINIV] = 1e6;
    S[CK + 2] = S[CS + 2] = S[CH + 2] = -1e6;
    S[CK + 4] = S[CS + 4] = S[CH + 4] = 1;
    S[CK + 6] = KICK_REFR; S[CS + 6] = SNARE_REFR; S[CH + 6] = HAT_REFR;
    S[CK + 7] = S[CS + 7] = S[CH + 7] = -1;
    S[LAMN] = 6.908 * 0.25; S[LAMD] = 0.25; S[LAM] = 6.908; S[FRISE] = 0.25;
    S[QUIET] = 1e3; S[BACK] = 1e3;
    S[A_PMIN] = P_MIN * TOP_SLACK; S[A_PMAX] = P_MAX;
    FL.fill(0); S[FBIN] = -1; S[FCNT] = 0;
    S[IN_DT] = NaN; S[IN_T] = NaN;
    o.dt = 0;
    o.on = 0; o.idle = 1;
    o.bass = o.mids = o.highs = o.bassN = o.midsN = o.highsN = o.energy = o.level = 0;
    o.kick = o.snare = o.hat = o.beat = o.drop = false;
    o.kickEnv = o.snareEnv = o.hatEnv = o.kickAmp = 0;
    o.kickCount = o.snareCount = o.hatCount = o.dropCount = 0;
    o.bpm = 60 / P_IDLE; o.period = P_IDLE; o.beatConf = 0; o.beatPhase = 0; o.beatCount = 0;
    o.barPhase = 0; o.bar = 0; o.beatInBar = 0; o.phrasePhase = 0; o.phrase = 0;
    o.build = 0; o.dropEnv = 0; o.calm = 1;
    o.spec.fill(0); o.specN.fill(0); o.kicks.fill(30); o.kickAmps.fill(0);
  }
  reset();

  // what run() is handed: this brain's memory, its output, and its options as numbers
  const B = {
    S, kT, kW, hT, hQ, hW, ringT, FL, edges, specR, specLo, specHi, o,
    P_MIN, P_MAX, P_IDLE, RMS_ON, HOLD, FADE, ATT, REL, NORM_T, NORM_FLOOR, LEVEL_T, KICK_T, SNARE_T, HAT_T,
    DROP_T, DROP_REFR, DROP_BUILD, STEP_RATIO, IDLE_KICK, IDLE_DROP_BEATS, SPEC_ATT, SPEC_REL,
  };

  function step(audio, dt, t) {
    S[IN_DT] = typeof dt === 'number' ? dt : NaN;
    S[IN_T] = typeof t === 'number' ? t : NaN;
    return run(B, audio);
  }

  return { o, step, reset, opts: C };
}
