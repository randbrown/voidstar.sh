// Guardian — its ears: turns the app's audio frame (field.audio) into the
// musical signals the journey is choreographed with: whether anything is
// playing, how loud each band is, where the kicks fall, the tempo and a beat
// grid that never jumps, builds and drops. Pure (no GL, no DOM), deterministic,
// and nothing is allocated per step: all state lives in typed arrays made once
// by makeBrain(). It hears the same music much the same from 30 frames a second
// up; at 15 some kicks fall between the frames.
//
//   const brain = makeBrain();
//   brain.step(audio, dt, t);       // once a frame; returns brain.o
//   brain.o                         // a plain object, updated in place
//   brain.reset()                   // starts over
//
// Feed it the audio frame as the app made it, not scaled by any slider:
// presence and tempo must not depend on how much the picture is asked to
// listen (./senses.js decides that, with what comes out of here). Of the frame
// it reads bands, spectrum, waveform and, where there is no wave, rms.
// `dt` is the step in seconds. `t` is optional: real seconds on a steady clock
// (field.time; an offset is fine). It is only used to see how long a step
// really was when the app cut dt short (after a stall field.dt stops at 0.1 s,
// or at one and a half frames of the frame cap), or to supply the step if dt
// is missing. A step longer than 1.5 s is taken as 1.5 s, and what was heard
// before it is forgotten (the tempo is not).
// Whatever arrives (no frame at all, NaN, a word where a number belongs)
// reads as silence, or as no time: nothing in here can be poisoned. And a step
// on which the frame could not be read leaves nothing behind: what comes back
// after it is not taken for a new hit.
//
// All of it is checked by scripts/check-qualia-guardian-ears.mjs (with --full:
// more tempi, genres, mixes and frame rates; that takes longer).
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
//   energy      0..1   overall, fast
//   level       0..1   overall, slow (~4 s)
// kicks
//   kick        bool   true for exactly one step per kick
//   kickEnv     0..1   set by a kick, decaying
//   kickAmp     0..1   strength of the latest kick (1 real, ≤ 0.32 for an idle "virtual" one)
//   kickCount   int    running total (virtual kicks included)
//   kicks       Float32Array(4)  seconds since each of the last 4 kicks (virtual ones
//                                included), newest first; 30 = never / long ago
//   kickAmps    Float32Array(4)  their strengths
//   groove      0..1   the kicks come as often as they usually do here: 1 while a groove
//                      runs, 0 some two seconds after its kick has gone, and where there is none
// tempo
//   bpm         eased beats per minute: 80..180 (slower or faster music is told at its double or its half)
//   period      seconds per beat as the grid runs right now (60 / bpm, not eased)
//   beatConf    0..1   how far the grid may be trusted (≥ 0.5 = locked): how well the music repeats
//                      itself at this tempo. It is kept, fading over most of a minute, while the
//                      kick of a groove is away: a breakdown is counted through.
//   beatPhase   0..1   position inside the beat, predicted; never steps back, never jumps
//   beatCount   int    beats so far; +1 each time beatPhase wraps
//   barPhase    0..1   4 beats;  bar  int = bars so far
//   phrase      int    phrases of 16 beats so far
//               (bar and phrase slide, never jump, so that a drop, or the first
//                kick after a break, becomes beat 1 of a phrase)
// structure
//   build       0..1   tension: the kick is away, the more so while highs / energy climb
//   drop        bool   one step: the kick is back after two seconds and more without it, or
//                      came in on a sharp step up in energy, or is the first thing out of a silence
//   dropEnv     0..1   set by a drop (1; 0.5 for the idle clock's own), decays over ~2 s
//   dropCount   int
//   calm        0..1   a quiet passage, or one without a beat (≈ 1 when idle)
// spectrum
//   spec        Float32Array(NSPEC) 0..1, log-spaced over bins 2 .. 0.7 n, fast attack / slow release
//               (audio.spectrum is a list of numbers: bytes 0..255 if it is an array of bytes,
//                else 0..1, whichever arrives on a step; a bin that is no finite number is empty)
//
// ── how it listens ───────────────────────────────────────────────────────────
// The app hands over what its analyser sees: the wave of the last 21 or 43 ms,
// and its spectrum. (The loudness, the rms, is taken off the wave in here.) It
// has a beat detector of its own, which is not used: that one goes by presets
// and a cooldown the performer sets for the piece at hand, and misses or invents
// kicks wherever they do not fit.
//   · onsets. What is struck gets louder from one frame to the next. That rise is
//     taken in five channels: four bands of the spectrum (in decibels) and the
//     rms (against its own average). Music that is mastered loud hardly moves in
//     decibels, a kick hardly moves the rms of a mix that is all bass: no channel
//     can be relied on alone, and they need not be. They are kept in bins of
//     12.5 ms, whatever the frame rate.
//   · the tempo. Music repeats itself from beat to beat. Every channel is
//     compared with itself one, two, three and four beats earlier, at every tempo
//     from 80 to 180 (hear(), score()); where that agrees best is the tempo. One
//     that is held is followed as it drifts, and given up only for another that
//     has been clearly better for over a second.
//   · the beat. The onsets of the last seconds are laid over one another bar on
//     bar (fold()): the beat is where they stand highest (look()). The strongest
//     of a bar's four beats counts for more than their mean, so a clap on every
//     other will do. If another quarter of the beat turns out to say more, on
//     average over some ten seconds, the grid moves over to it.
//   · the grid never jumps: every correction is paid off as a bounded change
//     of speed (0.4 … 2 × nominal), so beatPhase is continuous and monotone.
//   · kicks. A kick is a jump of the rms about as high as the last ones were. On
//     the beat less will do, and off it, where the music has a kick on all four,
//     it takes more: so a soft kick is told from a loud note of the bass.
//   · breaks. Where the kicks stop, the tempo and the beat are kept as they
//     stand, so that the drop lands on the grid. A chord that enters meanwhile is
//     as big as a kick, but not as deep: only what is both is the kick come back.
//     Where the hits keep coming, only smaller, the music was turned down: then
//     they are measured against how loud it is now.
//
// ── cost (node 22, one desktop core) ─────────────────────────────────────────
// About 12 µs a step on average; one with a look at the tempo, five times a second, 45 µs.

import { NSPEC } from './kit.js';
import { num } from './util.js';

const NRING = 4;
const SPEC_MAX = 32768;                          // bins of a spectrum that are looked at (the largest analyser has 16384)
const WAVE = 1024;                               // samples of the wave that its loudness is taken from, the newest: 21 ms

/** A build this strong is one in earnest: the journey winds up for its drop. */
export const BUILD_ON = 0.35;

// ── presence, levels, the idle clock ─────────────────────────────────────────
const H_MAX = 1.5;            // s: the longest step taken at face value
const RMS_ON = 0.010;         // rms above which sound counts as present
const HOLD = 1.2, FADE = 1.0; // s of quiet before idle starts to fade in, and the fade
const ATTACK = 0.015, RELEASE = 0.30;            // s: band followers
const LEVEL_T = 4;            // s
const SPEC_ATTACK = 0.02, SPEC_RELEASE = 0.30;   // s
const KICK_T = 0.20, DROP_T = 1.1;               // s: envelopes
const P_IDLE = 0.75;          // s: a beat of the idle clock (80 bpm)
const IDLE_KICK = 0.32;       // strength of an idle (virtual) kick on the first beat of a bar
const IDLE_DROP_BEATS = 128;  // an idle swell + soft drop every this many beats
const KEPT = 10;              // s of quiet after which the clock leaves the music's tempo for its own
const FORGOTTEN = 30;         // s of quiet after which that tempo is forgotten too

// ── onsets ───────────────────────────────────────────────────────────────────
const FDT = 0.0125, NR = 512, RMASK = NR - 1;    // kept in bins of 12.5 ms, the last 512 of them (6.4 s)
const NCH = 5, RMS = 4;       // channels: four bands of the spectrum, and the rms
const EDGE = [0, 3, 10, 48, 256];                // the bands' edges, in bins of a spectrum of 512
const NRAW = 8;               // bins that are kept as they came, for the blur…
const LATE = 2.5;             // …which is this many bins late
const W_TEMPO = [1, 1, 1, 0.5, 1];               // what each channel counts for in the tempo…
const W_BEAT = [0, 1, 1, 0.5, 2];                // …and in where the beat is

// ── tempo ────────────────────────────────────────────────────────────────────
const BPM_LO = 80, BPM_HI = 180;                 // a tempo is looked for in here…
const P_LO = 60 / 188, P_HI = 60 / 77;           // …and one that is held may drift out of it by this much
const NP = 113, STEP = Math.log(P_HI / P_LO) / (NP - 1);          // tempi that are tried (0.8% apart)
const I_LO = Math.ceil(Math.log(60 / BPM_HI / P_LO) / STEP - 0.5), I_HI = Math.floor(Math.log(60 / BPM_LO / P_LO) / STEP + 0.5);
const NLAG = Math.ceil(4 * P_HI / FDT) + 2;      // lags that are kept: four of the longest beats
const LAM = Math.exp(-FDT / 5);                  // the memory of it all: 5 s
const W_BACK = [1, 1, 0.7, 1.6], W_BACKS = 4.3;  // what one, two, three and four beats back count for, and their sum
const STILL = 3.2e-4;         // the variance of onsets that are no more than a steady sound's own flutter
const FLUTTER = 0.12;         // a rise of the rms by this much of what it is on average is no more than that either
const EVERY = 16;             // bins between two looks at the tempo (0.2 s)
const LOOK = EVERY * FDT;     // s
const FIRST = 0.25, FIRST_N = 160;               // a first tempo has to score this much, after this many bins (2 s)
const LEAST = 0.12, FOLLOW = 0.10;               // the least score of a rival, and of a tempo that is followed as it drifts…
const LEAST_AWAY = 0.30, FOLLOW_AWAY = 0.25;     // …and while the kick is away
const BETTER = 0.06;          // a rival has to be better by this much of what the held one lacks…
const RIVAL_T = 1.2, RIVAL_LOST = 0.4, RIVAL_AWAY = 6;            // …for this long (s): as a rule; with no trust left; with the kick away
const CONF_LO = 0.08, CONF_HI = 0.26;            // scores that earn no trust, and all of it
const CONF_KEPT = 0.005;      // what trust loses at a look while the kick is away (it is halved in half a minute)

// ── the beat ─────────────────────────────────────────────────────────────────
const NS = 64, NB = 16;       // a bar is folded into 64 slots, 16 to a beat
const MOVE = 1.05;            // another quarter of the beat has to say this much more than the one that is held…
const MOVE_N = 10, MOVE_AVG = 50;                // …on average over the last 50 looks, 10 at the least
const SLEW_T = 0.07;          // s: time constant of a phase correction…
const SLEW_UP = 1.0, SLEW_DN = 0.6;              // …within these bounds on the change of speed

// ── kicks ────────────────────────────────────────────────────────────────────
const KICK_GAP = 0.14;        // s: kicks come no closer than this
const ON_BEAT = 0.055;        // s: a kick this near the beat is on it
const PEAK_T = 0.04;          // s in which a kick reaches its full height and depth
const LATELY = 1.9;           // s: what counts as lately when kicks are counted
const HIT = 1 / LATELY;       // what one kick adds to that count
const DEEP = 0.45;            // the kick has gone: only what is this deep, against what it was, is the kick come back
const ALIKE = 0.6, ALIKE_N = 0.8;                // hits this high against the kick, and this often: it is not gone, only lost sight of
const REL_RISE = 0.6, REL_DEEP = 0.5, REL_N = 0.75;              // the same against how loud it is now: the music was turned down…
const QUIETER = 0.8;          // …if they are no higher than this against the kick as it was: else they are the kick itself, or a roll on the snare

const LUT = new Float64Array(256);               // the loudness a byte of the analyser stands for (it covers 70 dB)
for (let i = 0; i < 256; i++) LUT[i] = Math.pow(10, (i / 255 - 1) * 70 / 20);
const INV = new Float64Array(NLAG);              // LAM^-lag
for (let i = 0; i < NLAG; i++) INV[i] = Math.pow(LAM, -i);
const LAG = new Float64Array(NP), LIKELY = new Float64Array(NP); // a beat at each tempo that is tried, in bins; and how common such a tempo is
for (let i = 0; i < NP; i++) {
  const p = P_LO * Math.exp(i * STEP), x = Math.log2(60 / p / 125);
  LAG[i] = p / FDT; LIKELY[i] = 1 - 0.25 * x * x;
}

// ── state layout (one Float64Array) ──────────────────────────────────────────
let _i = 0;
const IN_DT = _i++, IN_T = _i++;                       // step()'s arguments, parked here so nothing is boxed
const NOW = _i++, TPREV = _i++, PRIMED = _i++, QUIET = _i++, BACK = _i++, ON = _i++;
const AB = _i++, AM = _i++, AH = _i++, AE = _i++, LV = _i++;
const EM = _i++, ES = _i++, HM = _i++, HS = _i++, TM = _i++, TS = _i++;
// onsets: the spectrum's size, the bin we are in, bins heard so far and for how long, the rms last read and its average
const NPREV = _i++, KBIN = _i++, NHEARD = _i++, HEARD = _i++, RP = _i++, RAVG = _i++;
// tempo: period, phase, beats, the correction still to be paid off, trust; whether there is a tempo (2: one taken up again);
// a rival and how long it has been better; looks since the beat was last moved; the tempo to go back to after a silence
const PER = _i++, PH = _i++, CNT = _i++, PERR = _i++, CONF = _i++, HELD = _i++, RIVAL = _i++, RIVALT = _i++, LOOKS = _i++, BEFORE = _i++, LEFT = _i++;
const FOUR = _i++, GOFF = _i++, GOFFT = _i++, NBAR = _i++, NPHR = _i++, BPMS = _i++;
// kicks: the floor a rise is measured from; the last kick's time, height and depth so far, and for how long these are still taken;
// a kick that is waited for (its depth); how high and deep kicks are; how many there are to a second, lately and as a rule
const FLOOR = _i++, LASTK = _i++, KPEAK = _i++, KPLOW = _i++, KPEAKT = _i++, KWAIT = _i++, KREF = _i++, KLOW = _i++, KD = _i++, KU = _i++, THERE = _i++;
// hits like the kick: how many, when; and against how loud it is: the average, the bump we are on and whether it was a kick,
// a kick's height and depth, how many hits have those, when, and how high and deep they are
const LIKE = _i++, LIKET = _i++, RFAST = _i++, BUMP = _i++, BUMPK = _i++, KREL = _i++, KBAL = _i++, RLIKE = _i++, RLIKET = _i++, RRISE = _i++, RLOW = _i++;
// structure: how established the groove is, build (and its peak, let go slowly), calm, drops, a step up in energy, the idle clock's beats
const GM = _i++, BUILD = _i++, BHOLD = _i++, CALM = _i++, DENV = _i++, DROPT = _i++, STEPT = _i++, STEPPED = _i++, IDLEB = _i++;
const KAMP = _i++, KENV = _i++, EDGEN = _i++;
const A_D = _i++, A_R = _i++, R_E = _i++;              // arguments and result of near()
const NSTATE = _i;

// ── helpers ──────────────────────────────────────────────────────────────────
// No double is ever passed to or returned from a function in this file: a call
// the engine decides not to inline boxes each one on the heap. Helpers read and
// write the state array instead, and the clamps are written out where they are used.

// What was heard is forgotten. The tempo itself stands, and how high and deep a kick is.
function forget(B) {
  const S = B.S;
  B.X.fill(0); B.R.fill(0); B.M.fill(0); B.RAW.fill(0); B.Y.fill(0); B.Z.fill(0); B.AVG.fill(0); B.PEND.fill(0); B.PENDL.fill(0);
  S[NHEARD] = 0; S[HEARD] = 0; S[HELD] = 0; S[RIVAL] = 0; S[RIVALT] = 0; S[LOOKS] = 0; S[FOUR] = 0; S[CONF] = 0;
}

// nb more bins have gone by, up to bin S[KBIN]: what rose meanwhile (PEND, and
// PENDL in loudness) is spread over them, evened out, and every channel compared
// with itself up to NLAG bins earlier. True if a look at the tempo is due.
function hear(B, nb) {
  const S = B.S, X = B.X, R = B.R, M = B.M, RAW = B.RAW, Y = B.Y, Z = B.Z, AVG = B.AVG, PEND = B.PEND, PENDL = B.PENDL;
  let k = (S[KBIN] | 0) - nb, n = S[NHEARD] | 0, due = false;
  const share = 1 / nb;
  for (let j = 0; j < nb; j++) {
    k++; n++;
    const k0 = k & 7, k1 = (k - 1) & 7, k2 = (k - 2) & 7, k3 = (k - 3) & 7, k4 = (k - 4) & 7, k5 = (k - 5) & 7, kr = k & RMASK;
    const a = FDT / 6 > 1 / n ? FDT / 6 : 1 / n;             // (an average over 6 s, a plain mean until then)
    let y = 0, z = 0;
    for (let c = 0; c < NCH; c++) {
      let q = c * NRAW;
      RAW[q + k0] = Math.sqrt(PEND[c] * share);
      const x = (RAW[q + k0] + 2 * RAW[q + k1] + 3 * RAW[q + k2] + 3 * RAW[q + k3] + 2 * RAW[q + k4] + RAW[q + k5]) / 12;
      const x0 = c * NR, r0 = c * NLAG;
      X[x0 + kr] = x; M[c] = M[c] * LAM + x;
      for (let l = 0; l < NLAG; l++) R[r0 + l] = R[r0 + l] * LAM + x * X[x0 + ((k - l) & RMASK)];
      // for the beat: the loudness that came, against this channel's usual
      const p = PENDL[c] * share;
      AVG[c] += (p - AVG[c]) * a;
      const v = AVG[c] > 1e-9 ? p / AVG[c] : 0;
      y += W_BEAT[c] * (v < 40 ? v : 40);
      if (c === RMS) z = p;
    }
    let q = NCH * NRAW;
    RAW[q + k0] = y;
    Y[kr] = (RAW[q + k0] + 2 * RAW[q + k1] + 3 * RAW[q + k2] + 3 * RAW[q + k3] + 2 * RAW[q + k4] + RAW[q + k5]) / 12;
    q += NRAW;
    RAW[q + k0] = z;
    Z[kr] = (RAW[q + k0] + 2 * RAW[q + k1] + 3 * RAW[q + k2] + 3 * RAW[q + k3] + 2 * RAW[q + k4] + RAW[q + k5]) / 12;
    if (k % EVERY === 0) due = true;
  }
  S[NHEARD] = n;
  for (let c = 0; c < NCH; c++) { PEND[c] = 0; PENDL[c] = 0; }
  return due;
}

// How well the onsets repeat at each tempo that is tried (SC): the normalised
// covariance one to four beats back, over the channels, each weighed by how much
// there is of it.
function score(B) {
  const S = B.S, R = B.R, M = B.M, SC = B.SC, n = S[NHEARD] | 0, lk = n < 6000 ? Math.pow(LAM, n) : 0, W = (1 - lk) / (1 - LAM);
  SC.fill(0);
  let tw = 0;
  for (let c = 0; c < NCH; c++) {
    const r0 = c * NLAG, m = M[c] / W, v = R[r0] / W - m * m;
    if (!(v > 1e-9)) continue;
    const w = W_TEMPO[c] * Math.sqrt(v), g = w / (v + STILL) / W_BACKS;
    tw += w;
    for (let i = 0; i < NP; i++) {
      let s = 0;
      for (let b = 1; b <= 4; b++) {
        const L = b * LAG[i], l = Math.floor(L), f = L - l;
        if (l + 1 >= NLAG || n - l < 24) continue;
        s += W_BACK[b - 1] * ((R[r0 + l] * (1 - f) + R[r0 + l + 1] * f) * (1 - LAM) / (1 - lk * INV[l]) - m * m);
      }
      SC[i] += g * s;
    }
  }
  if (tw > 0) for (let i = 0; i < NP; i++) SC[i] *= LIKELY[i] / tw;
}

// The best score within 5% of the tempo that is held (its index in SC).
function around(B) {
  const SC = B.SC, x = Math.log(B.S[PER] / P_LO) / STEP;
  let lo = Math.ceil(x - 6), hi = Math.floor(x + 6);
  if (lo < 0) lo = 0;
  if (hi > NP - 1) hi = NP - 1;
  let c = lo;
  for (let i = lo; i <= hi; i++) if (SC[i] > SC[c]) c = i;
  return c;
}

// The onsets of the last seconds, laid over one another bar on bar: slot 0 is
// now, slot j is j sixteenths of a beat ago (modulo a bar). FY for the beat,
// FZ the rms alone. BM and BB are the first folded further, into one beat: the
// mean of the bar's four, and what speaks for a beat there (that mean, and more
// than that the strongest of the four: a clap on every other).
function fold(B) {
  const S = B.S, Y = B.Y, Z = B.Z, FY = B.FY, FZ = B.FZ, BM = B.BM, BB = B.BB;
  FY.fill(0); FZ.fill(0);
  const k = S[KBIN] | 0, n = S[NHEARD] < NR - 1 ? S[NHEARD] | 0 : NR - 1, bar = 4 * S[PER], back = S[NOW] - k * FDT + LATE * FDT;
  let w = 1;
  for (let i = 0; i < n; i++) {
    const x = ((i + 0.5) * FDT + back) / bar, q = (x - Math.floor(x)) * NS, j = Math.floor(q), f = q - j, j0 = j & (NS - 1), j1 = (j + 1) & (NS - 1);
    const y = w * Y[(k - i) & RMASK], z = w * Z[(k - i) & RMASK];
    FY[j0] += y * (1 - f); FY[j1] += y * f; FZ[j0] += z * (1 - f); FZ[j1] += z * f;
    w *= LAM;
  }
  for (let i = 0; i < NB; i++) {
    const a = FY[i], b = FY[i + NB], c = FY[i + 2 * NB], d = FY[i + 3 * NB];
    let m = a > b ? a : b; if (c > m) m = c; if (d > m) m = d;
    BM[i] = 0.25 * (a + b + c + d); BB[i] = 0.4 * BM[i] + 0.6 * m;
  }
}

// Where within S[A_R] beats of S[A_D] (beats ago) the onsets stand highest: the offset, in S[R_E].
function near(B) {
  const S = B.S, BM = B.BM;
  let bv = -1, be = 0;
  for (let i = -6; i <= 6; i++) {
    const e = i / 6 * S[A_R];
    let x = S[A_D] + e; x = (x - Math.floor(x)) * NB;
    const j = Math.floor(x), f = x - j, v = (BM[j & (NB - 1)] * (1 - f) + BM[(j + 1) & (NB - 1)] * f) * (1 - 0.35 * (i < 0 ? -i : i) / 6);
    if (v > bv) { bv = v; be = e; }
  }
  S[R_E] = be;
}

// A look at the tempo and the beat.
function look(B) {
  const S = B.S, SC = B.SC, BB = B.BB, Q = B.Q;
  if (S[NHEARD] < 80) return;
  score(B);
  const away = S[THERE] < 0.3;                              // the kick has gone: the grid is kept as it is

  // ── the tempo ──
  let bi = I_LO;
  for (let i = I_LO; i <= I_HI; i++) if (SC[i] > SC[bi]) bi = i;
  const bs = SC[bi];
  let bp = LAG[bi] * FDT;                                   // the best there is (between two that are tried: the top of a parabola)
  if (bi > 0 && bi < NP - 1) {
    const a = SC[bi - 1], c = SC[bi + 1], d = a - 2 * bs + c;
    let x = d < 0 ? 0.5 * (a - c) / d : 0; x = x > -0.5 ? (x < 0.5 ? x : 0.5) : -0.5;
    bp *= Math.exp(STEP * x);
  }
  let fresh = S[HELD] === 2;                                // (taken up again after a silence: the beat has to be found)
  if (fresh) S[HELD] = 1;
  if (S[HELD] === 0) {
    if (bs > FIRST && S[NHEARD] > FIRST_N) { S[PER] = bp; S[HELD] = 1; fresh = true; }
  } else {
    const c = around(B), cs = SC[c], P = S[PER], q = bp / P;
    // (the same tempo, or its double or half: they fit equally well, and the one we have stays)
    const same = (q > 0.96 && q < 1.04) || (q > 1.92 && q < 2.08) || (q > 0.48 && q < 0.52);
    if (!same && bs > cs + BETTER * (1 - cs) + 0.02 && bs > (away ? LEAST_AWAY : LEAST)) {
      if (bp > S[RIVAL] * 0.96 && bp < S[RIVAL] * 1.04) S[RIVALT] += LOOK; else { S[RIVAL] = bp; S[RIVALT] = 0; }
      if (S[RIVALT] > (away ? RIVAL_AWAY : S[CONF] > 0.5 ? RIVAL_T : RIVAL_LOST)) { S[PER] = bp; S[RIVALT] = 0; fresh = true; }
    } else S[RIVALT] = S[RIVALT] > LOOK ? S[RIVALT] - LOOK : 0;
    if (!fresh && c > 0 && c < NP - 1 && cs > (away ? FOLLOW_AWAY : FOLLOW)) {
      const a = SC[c - 1], e = SC[c + 1], d = a - 2 * cs + e;
      if (d < 0) {
        let x = 0.5 * (a - e) / d; x = x > -1 ? (x < 1 ? x : 1) : -1;
        const p = P + (LAG[c] * FDT * Math.exp(STEP * x) - P) * 0.25;
        S[PER] = p > P_LO ? (p < P_HI ? p : P_HI) : P_LO;
      }
    }
  }
  let u = ((S[HELD] === 0 ? 0 : SC[around(B)]) - CONF_LO) / (CONF_HI - CONF_LO); u = u > 0 ? (u < 1 ? u : 1) : 0; u = u * u * (3 - 2 * u);
  S[CONF] += (u - S[CONF]) * (u > S[CONF] ? 0.25 : away ? CONF_KEPT : 0.12);
  if (S[HELD] === 0) return;

  // ── the beat ── an onset d beats ago was on it if d is a whole number more than where the grid stands
  fold(B);
  const p0 = S[PH] + S[PERR];
  if (fresh) {
    let bv = -1, bd = 0;
    for (let i = 0; i < NB; i++) if (BB[i] > bv) { bv = BB[i]; bd = i / NB; }
    S[A_D] = bd; S[A_R] = 0.06; near(B);
    const e = bd + S[R_E] - p0;
    S[PERR] += e - Math.round(e); S[LOOKS] = 0;
  } else {
    // how much speaks for the beat as it stands, and for one a quarter, a half and three quarters later: on
    // average over the last looks, for at any one of them whatever was struck last stands out
    const n = S[LOOKS] += 1, a = n < MOVE_AVG ? 1 / n : 1 / MOVE_AVG;
    let e0 = 0, bq = 0, eb = 0;
    S[A_R] = 0.11;
    for (let j = 0; j < 4; j++) {
      S[A_D] = p0 + j / 4; near(B);
      let x = S[A_D] + S[R_E]; x = (x - Math.floor(x)) * NB;
      const i = Math.floor(x), f = x - i;
      Q[j] += (BB[i & (NB - 1)] * (1 - f) + BB[(i + 1) & (NB - 1)] * f - Q[j]) * a;
      if (j === 0) e0 = S[R_E];
      if (Q[j] > Q[bq]) { bq = j; eb = S[R_E]; }
    }
    if (bq > 0 && Q[bq] > MOVE * Q[0] && n >= MOVE_N && !away) {
      const e = bq / 4 + eb;
      S[PERR] += e > 0.5 ? e - 1 : e; S[LOOKS] = 0;
    } else S[PERR] += e0 * (away ? 0.08 : 0.35);
  }

  // is there a kick on all four beats of the bar? the least of them, against the strongest rise anywhere
  const FZ = B.FZ;
  let mx = 1e-9, mn = 1e9;
  for (let i = 0; i < NS; i++) if (FZ[i] > mx) mx = FZ[i];
  for (let j = 0; j < 4; j++) {
    let x = (S[PH] + S[PERR] + j) / 4; x = (x - Math.floor(x)) * NS;
    const i = Math.floor(x);
    let m = 0;
    for (let q = -2; q <= 2; q++) { const v = FZ[(i + q + NS) & (NS - 1)]; if (v > m) m = v; }
    if (m < mn) mn = m;
  }
  S[FOUR] = mn / mx;
}

// One step of one brain: B is what makeBrain() made for it (its memory, its output).
// This is one function for all brains, not one made anew inside each: an engine works
// the constants above into a function there is one copy of, and where there are several
// it reads every constant from memory each time it is used, which is slower and allocates
// a number here and there on every step. The quale has two brains (./senses.js).
function run(B, audio) {
  const S = B.S, o = B.o, ringT = B.ringT, PREV = B.PREV, PEND = B.PEND, PENDL = B.PENDL, E = B.E, edges = B.edges, specR = B.specR;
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
  if (h > H_MAX) { h = H_MAX; forget(B); }           // (what was heard before it is no guide to where the beat is now)
  const now = (S[NOW] += h);
  let u = 0, v = 0;                                  // scratch: u for smoothstep, v for clamps

  // ── 2 · inputs ───────────────────────────────────────────────────────────
  // The one place the audio frame is read, by the rule everything from outside is read by
  // (num() in ./util.js): a level is a finite number, held to 0..1; anything else in its place
  // (NaN, Infinity, a word, nothing at all) is silence for this step. (The rule is written out
  // here for a number, and num() only sees what is not one: a number handed to a function may
  // cost an allocation, and this runs every step.) The bins of a spectrum are the one exception:
  // there a string is not read as a number.
  let inB = 0, inM = 0, inH = 0, inT = 0, inR = 0, readR = false;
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
    y = audio.rms;
    if (typeof y === 'number') { if (y - y === 0) { readR = true; inR = y > 0 ? (y < 1 ? y : 1) : 0; } } else if (typeof y === 'string') { inR = num(y, 0, 1, -1); readR = inR >= 0; if (!readR) inR = 0; }
    // Better than that number is the wave it was taken from, and of that its end: the app smooths the rms (its "react
    // smooth", which is on unless the performer turns it off), some of its sources give a wave twice as long as
    // others, and a kick that is smeared is no jump. (A wave with nothing in it is not what a source with an rms
    // sounds like: then the number stands.)
    const wave = audio.waveform;
    if (wave instanceof Uint8Array) {
      const n = wave.length, from = n > WAVE ? n - WAVE : 0;
      let q = 0;
      for (let i = from; i < n; i++) { const d = wave[i] - 128; q += d * d; }
      if (q > 0) { inR = Math.sqrt(q / (n - from)) / 128; readR = true; }
    }
    // a spectrum is a list with a length that is a number (its bins are read further down: each a finite number, or empty)
    spec = audio.spectrum;
    if (spec !== null && typeof spec === 'object') {
      y = spec.length;
      if (typeof y === 'number' && y >= 1 && y < Infinity) nSpec = y < SPEC_MAX ? y | 0 : SPEC_MAX;
    }
  }
  const hasSpec = nSpec > 0, bytes = hasSpec && spec.BYTES_PER_ELEMENT === 1;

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
    S[AB] = inB; S[AM] = inM; S[AH] = inH; S[AE] = S[LV] = inT;
    S[EM] = S[ES] = 0.55 * inB + 0.30 * inM + 0.15 * inH; S[HM] = S[HS] = inH; S[TM] = S[TS] = inT;
    S[RP] = S[FLOOR] = inR;
    S[BACK] = 1e3;
  } else {
    S[ON] += (onT - S[ON]) * (1 - Math.exp(-h / (onT > S[ON] ? 0.12 : 0.2)));
    if (S[ON] > 0.9995) S[ON] = 1; else if (S[ON] < 0.0005) S[ON] = 0;
  }
  const on = S[ON], idle = 1 - on;
  u = (idle - 0.55) / 0.40; u = u > 0 ? (u < 1 ? u : 1) : 0;
  const idleW = u * u * (3 - 2 * u);

  // ── 4 · bands ────────────────────────────────────────────────────────────
  const kAtt = 1 - Math.exp(-h / ATTACK), kRel = 1 - Math.exp(-h / RELEASE);
  S[AB] += (inB - S[AB]) * (inB > S[AB] ? kAtt : kRel);
  S[AM] += (inM - S[AM]) * (inM > S[AM] ? kAtt : kRel);
  S[AH] += (inH - S[AH]) * (inH > S[AH] ? kAtt : kRel);
  S[AE] += (inT - S[AE]) * (1 - Math.exp(-h / (inT > S[AE] ? 0.03 : 0.25)));
  const aB = S[AB], aM = S[AM], aH = S[AH], aE = S[AE];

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

  // ── 5 · onsets ───────────────────────────────────────────────────────────
  // what rose since the last step that could be read: in each band of the spectrum, by decibels and by loudness.
  // A steady sound seems to have a rhythm of its own there, in two ways. One step of the analyser's bytes is taken
  // for no rise: a smooth swell climbs them at even distances. And a bin has risen only if it stands above what its
  // neighbours were, too: between the overtones of a held note the bins flutter, as evenly as the frames come…
  if (hasSpec) {
    const same = S[NPREV] === nSpec, sk = bytes ? 1 : 255;
    if (!same) {
      S[NPREV] = nSpec;
      E[0] = 0;
      for (let b = 1; b <= RMS; b++) { const e = Math.round(EDGE[b] * nSpec / 512); E[b] = e > E[b - 1] ? e : E[b - 1] + 1; if (E[b] > nSpec) E[b] = nSpec; }
    }
    let below = 0;                                   // (what the bin below was)
    for (let b = 0; b < RMS; b++) {
      const e0 = E[b], e1 = E[b + 1];
      let d = 0, l = 0;
      for (let i = e0; i < e1; i++) {
        const y = spec[i], was = PREV[i], up = PREV[i + 1];
        let p = was > below ? was : below;
        if (up > p) p = up;
        below = was;
        if (typeof y !== 'number' || y - y !== 0) continue;
        const q = y > 0 ? (y * sk < 255 ? (y * sk + 0.5) | 0 : 255) : 0;
        if (q > p + 1) { d += q - p - 1; l += LUT[q] - LUT[p]; }
        PREV[i] = q;
      }
      if (same && e1 > e0) { PEND[b] += d / (e1 - e0) / 255; PENDL[b] += l / (e1 - e0); }
    }
  }
  // …and in the rms, against how loud it is on the whole (that flutters, too)
  S[HEARD] += h;
  const r = readR ? inR : S[RP], jump = r - S[RP];
  S[RP] = r;
  v = h / 3; if (v < h / S[HEARD]) v = h / S[HEARD]; if (!(v < 1)) v = 1;
  S[RAVG] += (r - S[RAVG]) * v;
  v = jump / (S[RAVG] + 0.002) - FLUTTER;
  if (v > 0) { PEND[RMS] += 0.15 * v; PENDL[RMS] += v; }

  // ── 6 · tempo ────────────────────────────────────────────────────────────
  // the grid runs on; a pending correction is paid off as a bounded change of speed
  let ph = S[PH], cnt = S[CNT];
  const adv = h / S[PER];
  let corr = 0;
  if (S[PERR] !== 0) {
    corr = S[PERR] * (1 - Math.exp(-h / SLEW_T));
    if (corr > SLEW_UP * adv) corr = SLEW_UP * adv; else if (corr < -SLEW_DN * adv) corr = -SLEW_DN * adv;
    S[PERR] -= corr;
  }
  const moved = adv + corr;
  ph += moved;
  let wraps = 0;
  if (ph >= 1) { wraps = Math.floor(ph); ph -= wraps; cnt += wraps; }
  S[PH] = ph; S[CNT] = cnt;

  // idle: trust fades, and after a while the clock relaxes to a gentle tempo of its own
  if (idleW > 0) {
    if (S[QUIET] > KEPT || S[HELD] === 0) { S[PER] += (P_IDLE - S[PER]) * (1 - Math.exp(-h / 3)) * idleW; S[LEFT] = 1; }
    S[CONF] *= Math.exp(-h * idleW / 1.5);
    S[IDLEB] += moved;
  } else S[IDLEB] = 0;
  const bin = Math.floor(now / FDT), nb = bin - S[KBIN];
  S[KBIN] = bin;
  if (S[QUIET] > FORGOTTEN) { if (S[NHEARD] > 0) forget(B); PEND.fill(0); PENDL.fill(0); S[HEARD] = 0; }
  else {
    // (the sound is back after a silence: at the tempo there was)
    if (S[LEFT] !== 0 && present) { S[LEFT] = 0; if (S[HELD] !== 0) { S[PER] = S[BEFORE]; S[HELD] = 2; } }
    if (nb > 0 && hear(B, nb) && present) { look(B); if (S[HELD] !== 0) S[BEFORE] = S[PER]; }
  }
  const P = S[PER], conf = S[CONF];

  // ── 7 · kicks ────────────────────────────────────────────────────────────
  // how many there are to a second: lately, and as a rule (which is learnt while they come)
  const kF = Math.exp(-h / LATELY);
  S[KD] *= kF; S[LIKE] *= kF; S[RLIKE] *= kF;
  const lately = S[KD];
  let there = S[KU] > 0.1 ? lately / S[KU] : 1;      // …the one over the other: about 1 in a groove, 0 when the kick has gone
  if (there < ALIKE && S[LIKE] > ALIKE_N * S[KU]) there = ALIKE;
  S[THERE] = there;
  S[KU] += (S[KD] - S[KU]) * (1 - Math.exp(-h / (there > 0.5 ? 12 : 40)));
  u = (there - 0.15) / 0.4; u = u > 0 ? (u < 1 ? u : 1) : 0;
  const groove = u * u * (3 - 2 * u);

  // how far the rms stands above where it last came to rest, and how loud the lowest of it is (43..140 Hz of a spectrum of 512 bins)
  const rise = r - S[FLOOR], low = hasSpec ? LUT[PREV[E[1] > 2 ? 1 : 0]] + LUT[PREV[E[1] - 1]] : 0;
  S[FLOOR] = r < S[FLOOR] ? r : S[FLOOR] + rise * (1 - Math.exp(-h / 0.06));
  S[KREF] *= Math.exp(-h / (there > 0.3 ? 12 : 30));
  if (S[KPEAKT] > 0) {
    // the last kick, still on its way up: how high it goes, and how deep
    if (rise > S[KPEAK]) S[KPEAK] = rise;
    if (low > S[KPLOW]) S[KPLOW] = low;
    S[KPEAKT] -= h;
    if (S[KPEAKT] <= 0) {
      S[KREF] += (S[KPEAK] - S[KREF]) * (S[KPEAK] > S[KREF] ? 0.5 : 0.2);
      if (S[KLOW] === 0) S[KLOW] = S[KPLOW]; else if (there >= 0.3) S[KLOW] += (S[KPLOW] - S[KLOW]) * 0.15;
    }
  }

  // Turned down (or another, quieter piece): what a kick was against the loudness then, these hits are against the
  // loudness now, and they come as often. Then that is how high and how deep a kick is from here on.
  S[RFAST] += (r - S[RFAST]) * (1 - Math.exp(-h / 1.2));
  if (jump > 0) { if (rise > S[BUMP]) S[BUMP] = rise; } else if (S[BUMP] > 0) {
    const rel = S[BUMP] / (S[RFAST] + 0.002), bal = low / (r + 0.002);
    if (S[BUMPK] > 0) {
      if (S[KREL] === 0) { S[KREL] = rel; S[KBAL] = bal; }
      else if (there >= 0.3) { S[KREL] += (rel - S[KREL]) * 0.15; S[KBAL] += (bal - S[KBAL]) * 0.15; }
    }
    if (rel > REL_RISE * S[KREL] && bal > REL_DEEP * S[KBAL] && now - S[RLIKET] > KICK_GAP) {
      S[RLIKET] = now; S[RLIKE] += HIT;
      S[RRISE] += (S[BUMP] - S[RRISE]) * 0.4; S[RLOW] += (low - S[RLOW]) * 0.4;
      // (and the first that is heard again is no drop)
      if (there < 0.5 && S[RLIKE] > REL_N * S[KU] && S[RRISE] < QUIETER * S[KREF]) { S[KREF] = S[RRISE]; S[KLOW] = S[RLOW]; S[DROPT] = now; }
    }
    S[BUMP] = 0; S[BUMPK] = 0;
  }

  // a kick is a jump of the rms about as high as the last ones were; on the beat less will do
  // (and where frames are long, it may have come well before the one it is seen in)
  let realKick = false;
  const off = (ph + S[PERR] - Math.round(ph + S[PERR])) * P, late = h > 1 / 60 ? h - 1 / 60 : 0;
  const onBeat = conf >= 0.5 && off < ON_BEAT + late && off > -ON_BEAT;
  let thr = conf >= 0.5 ? (onBeat ? 0.4 : S[FOUR] > 0.5 ? 1.4 : 0.72) : 0.6;
  if (there < 0.3 && thr < 0.7) thr = 0.7;
  thr *= S[KREF];
  if (rise > ALIKE * S[KREF] && rise > 0.1 * S[RAVG] + 0.004 && jump > 0.7 * ALIKE * S[KREF] && S[KREF] > 0 && low > DEEP * S[KLOW] && now - S[LIKET] > KICK_GAP) { S[LIKET] = now; S[LIKE] += HIT; }
  S[KWAIT] -= h;
  // (while the kick is away, its depth is waited for: a frame or three)
  if (present && rise > thr && jump > 0.7 * thr && rise > 0.25 * S[RAVG] + 0.004 && now - S[LASTK] > KICK_GAP && S[KPEAKT] <= 0) S[KWAIT] = there < 0.3 ? (h < 0.03 ? 0.05 : 1.7 * h) : 1e-9;
  if (S[KWAIT] > 0 && (there >= 0.3 || low > DEEP * S[KLOW])) {
    realKick = true;
    S[LASTK] = now; S[KPEAK] = rise; S[KPLOW] = low; S[KPEAKT] = PEAK_T; S[KWAIT] = 0; S[BUMPK] = 1;
    if (S[KREF] === 0) S[KREF] = rise;
    S[KD] += HIT;
    if (conf >= 0.5) S[GM] += (1 - S[GM]) * 0.1;     // a groove is established by some ten kicks on a grid
  }
  if (there < 0.3) S[GM] *= Math.exp(-h / 90);       // …and remembered through the longest breaks

  // ── 8 · structure ────────────────────────────────────────────────────────
  const trendH = (S[HM] - S[HS]) / (S[HS] + 0.08), trendT = (S[TM] - S[TS]) / (S[TS] + 0.08);
  v = (trendH > trendT * 1.3 ? trendH : trendT * 1.3) / 0.5;
  const climb = v > 0 ? (v < 1 ? v : 1) : 0;
  u = ((S[TS] - S[TM]) / (S[TS] + 0.02) - 0.25) / 0.35; u = u > 0 ? (u < 1 ? u : 1) : 0;
  const fall = u * u * (3 - 2 * u);
  u = (0.4 - there) / 0.38; u = u > 0 ? (u < 1 ? u : 1) : 0;
  const sustain = u * u * (3 - 2 * u);
  v = 0.12 + 0.33 * sustain + 0.70 * climb;
  let buildT = on * (S[GM] < 0.5 ? 2 * S[GM] : 1) * (1 - groove) * (1 - 0.8 * fall) * (v < 1 ? v : 1);
  // idle has its own slow swell, so "a drop" still happens now and then with the sound off
  let vDrop = false;
  if (idleW > 0) {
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

  // a real kick is a drop if it lands on a sharp step up in (bass-weighted) energy, is the first
  // thing out of a silence, or is the kick of a groove come back after two seconds and more without it
  if (S[STEPT] > 0) S[STEPT] -= h;
  if (S[EM] > 1.8 * (S[ES] + 0.03) && S[EM] - S[ES] > 0.10 && on > 0.5) { if (S[STEPPED] === 0) { S[STEPPED] = 1; S[STEPT] = 0.8; } } else S[STEPPED] = 0;
  let drop = false, dropAmp = 0;
  const refr = P * 8 > 4 ? P * 8 : 4;                // s between drops
  if (realKick && now - S[DROPT] > refr && now > 1.5) {
    if (S[BACK] < 0.35 || S[STEPT] > 0 || (S[GM] > 0.5 && lately < 0.5 * HIT && (there < 0.25 || (there < 0.55 && bhold >= 0.30)))) { drop = true; dropAmp = 1; }
  }
  if (vDrop && !drop) { drop = true; dropAmp = 0.5 * idleW; }
  S[DENV] *= Math.exp(-h / DROP_T);
  let anchor = realKick && onBeat && there < 0.2;    // (the first kick after a break)
  if (drop) {
    if (dropAmp > S[DENV]) S[DENV] = dropAmp;
    // (a groove has to go on after its drop, or the next kick is none)
    if (dropAmp === 1) { S[DROPT] = now; S[STEPT] = 0; S[GM] *= 0.6; bhold = 0; anchor = true; }
  }
  S[BHOLD] = bhold;

  v = (S[TM] - S[TS]) / (S[TS] + 0.05) / 0.5;
  const swell = v > 0 ? (v < 1 ? v : 1) : 0;
  u = (aE - 0.4) / 0.4; u = u > 0 ? (u < 1 ? u : 1) : 0;
  const loud = u * u * (3 - 2 * u);
  u = (conf - 0.15) / 0.35; u = u > 0 ? (u < 1 ? u : 1) : 0;
  const beatless = 1 - groove * u * u * (3 - 2 * u);
  const calmT = idle * (1 - 0.5 * build) + on * beatless * (1 - build) * (1 - 0.45 * loud) * (1 - 0.35 * swell);
  S[CALM] += (calmT - S[CALM]) * (S[PRIMED] !== 0 ? 1 - Math.exp(-h / 0.9) : 1);

  // bar / phrase: beat numbers plus an offset that slides (never jumps) so a
  // drop, or the first kick after a break, becomes beat 1 of a phrase
  if (anchor) {
    let dl = -(Math.round(cnt + ph + S[PERR]) + S[GOFF]) / 16;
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
  const nBar = Math.floor(barPos / 4), nPhr = Math.floor(barPos / 16);
  const dBar = S[PRIMED] !== 0 && nBar > S[NBAR] ? nBar - S[NBAR] : 0;
  const dPhr = S[PRIMED] !== 0 && nPhr > S[NPHR] ? nPhr - S[NPHR] : 0;
  S[NBAR] = nBar; S[NPHR] = nPhr;

  // the kicks that are told: real ones, or the idle clock's own on each beat
  let kick = false, kAmp = 0, kAge = 0;
  if (realKick) { kick = true; kAmp = 1; } else if (wraps > 0 && idleW > 0.02) {
    const bi = Math.floor(barPos) - 4 * nBar;
    kick = true;
    kAge = moved > 0 ? h * ph / moved : 0;                  // when in this step the boundary was crossed
    if (kAge > h) kAge = h;
    kAmp = IDLE_KICK * idleW * (bi === 0 ? 1 : bi === 2 ? 0.75 : 0.5);
  }
  let env = S[KENV] * Math.exp(-h / KICK_T);
  if (kick) {
    v = kAmp * Math.exp(-kAge / KICK_T);
    if (v > env) env = v;
    for (let i = NRING - 1; i > 0; i--) { ringT[i] = ringT[i - 1]; o.kickAmps[i] = o.kickAmps[i - 1]; }
    ringT[0] = now - kAge; o.kickAmps[0] = kAmp;
    S[KAMP] = kAmp;
    o.kickCount += 1;
  }
  S[KENV] = env;

  // ── 9 · spectrum ─────────────────────────────────────────────────────────
  const kSa = 1 - Math.exp(-h / SPEC_ATTACK), kSr = 1 - Math.exp(-h / SPEC_RELEASE);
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
    const sk = bytes ? 1 / 255 : 1, last = nSpec - 1;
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
      let q = specR[i];
      q += (y - q) * (y > q ? kSa : kSr);
      specR[i] = first ? y : q;
    }
  } else {
    for (let i = 0; i < NSPEC; i++) specR[i] -= specR[i] * kSr;
  }
  if (idle > 0) {
    for (let i = 0; i < NSPEC; i++) {
      // idle: a slow swell drifting across the bands, a soft bump at the low end on each virtual kick
      // (it stands at 0.3: the worlds take the length of a spike or a mane from it, and are drawn for that)
      const x = i / (NSPEC - 1);
      const y = 0.30 + 0.16 * Math.sin(now * 0.31 + x * 5.0) + 0.10 * Math.sin(now * 0.83 - x * 11.0) + 0.30 * env * (1 - x) * (1 - x) * (1 - x);
      o.spec[i] = on * specR[i] + idle * y;
    }
  } else for (let i = 0; i < NSPEC; i++) o.spec[i] = specR[i];

  // ── 10 · out ─────────────────────────────────────────────────────────────
  o.dt = h;
  o.on = on; o.idle = idle;
  let energy = aE;
  if (idle > 0) {
    const iB = 0.14 + 0.10 * (0.5 + 0.5 * Math.sin(now * 0.42)), iM = 0.12 + 0.04 * Math.sin(now * 0.27 + 1.3), iH = 0.08 + 0.03 * Math.sin(now * 0.61 + 2.1);
    o.bass = on * aB + idle * iB; o.mids = on * aM + idle * iM; o.highs = on * aH + idle * iH;
    energy = on * aE + idle * (iB + iM + iH) / 3;
  } else { o.bass = aB; o.mids = aM; o.highs = aH; }
  o.energy = energy;
  let kLv = 1 - Math.exp(-h / LEVEL_T);
  if (kLv < kInit) kLv = kInit;
  S[LV] += (energy - S[LV]) * kLv;
  o.level = S[LV];
  o.kick = kick; o.kickEnv = env; o.kickAmp = S[KAMP];
  S[BPMS] += (60 / P - S[BPMS]) * (S[PRIMED] !== 0 ? 1 - Math.exp(-h / 0.2) : 1);
  o.bpm = S[BPMS]; o.period = P;
  o.beatConf = conf; o.beatPhase = ph; o.beatCount = cnt; o.groove = S[KU] > 0.1 ? groove : 0;
  o.barPhase = barPos * 0.25 - nBar;
  o.bar += dBar; o.phrase += dPhr;
  o.build = build; o.drop = drop; o.dropEnv = S[DENV]; o.calm = S[CALM];
  if (drop) o.dropCount += 1;
  for (let i = 0; i < NRING; i++) { const a = now - ringT[i]; o.kicks[i] = a < 30 ? a : 30; }
  S[PRIMED] = 1;
  return o;
}

/**
 * @returns {{ o: object, step: (audio: object, dt: number, t?: number) => object, reset: () => void }}
 */
export function makeBrain() {
  // (every number starts as a fraction, so these stay plain doubles to the engine; reset() gives them their values)
  const o = {
    dt: 0.5,
    on: 0.5, idle: 0.5,
    bass: 0.5, mids: 0.5, highs: 0.5, energy: 0.5, level: 0.5,
    kick: false, kickEnv: 0.5, kickAmp: 0.5, kickCount: 0.5, groove: 0.5,
    kicks: new Float32Array(NRING), kickAmps: new Float32Array(NRING),
    bpm: 0.5, period: 0.5, beatConf: 0.5, beatPhase: 0.5, beatCount: 0.5, barPhase: 0.5, bar: 0.5, phrase: 0.5,
    build: 0.5, drop: false, dropEnv: 0.5, dropCount: 0.5, calm: 0.5,
    spec: new Float32Array(NSPEC),
  };
  const f = (n) => new Float64Array(n);
  const B = {
    o, S: f(NSTATE), ringT: f(NRING),
    // onsets: the last spectrum and its bands' edges; what has risen since the last bin (PEND by decibels, PENDL by
    // loudness), raw bins for the blur, and the last NR bins: by channel (X), and for the beat (Y, and Z the rms alone)
    PREV: new Uint8Array(SPEC_MAX), E: new Int32Array(5), PEND: f(NCH), PENDL: f(NCH), RAW: f((NCH + 2) * NRAW), X: f(NCH * NR), Y: f(NR), Z: f(NR),
    // tempo: each channel times itself so many bins earlier (R), its sum (M), its usual loudness (AVG), the scores
    R: f(NCH * NLAG), M: f(NCH), AVG: f(NCH), SC: f(NP),
    // the beat: a bar (FY, FZ) and a beat (BM, BB) of onsets, and what the four quarters of a beat have to say
    FY: f(NS), FZ: f(NS), BM: f(NB), BB: f(NB), Q: f(4),
    edges: new Float32Array(NSPEC + 1), specR: new Float32Array(NSPEC),
  };
  const S = B.S;
  function reset() {
    S.fill(0); B.ringT.fill(-1e6); B.specR.fill(0); B.edges.fill(0); B.PREV.fill(0); B.Q.fill(0);
    forget(B);
    S[PER] = P_IDLE; S[BPMS] = 60 / P_IDLE;
    S[LASTK] = -1e6; S[LIKET] = -1e6; S[RLIKET] = -1e6; S[DROPT] = -1e6;
    S[QUIET] = 1e3; S[BACK] = 1e3;
    S[IN_DT] = NaN; S[IN_T] = NaN;
    o.dt = 0;
    o.on = 0; o.idle = 1;
    o.bass = o.mids = o.highs = o.energy = o.level = 0;
    o.kick = o.drop = false;
    o.kickEnv = o.kickAmp = o.kickCount = o.dropCount = o.groove = 0;
    o.bpm = 60 / P_IDLE; o.period = P_IDLE; o.beatConf = 0; o.beatPhase = 0; o.beatCount = 0;
    o.barPhase = 0; o.bar = 0; o.phrase = 0;
    o.build = 0; o.dropEnv = 0; o.calm = 1;
    o.spec.fill(0); o.kicks.fill(30); o.kickAmps.fill(0);
  }
  reset();
  function step(audio, dt, t) {
    S[IN_DT] = typeof dt === 'number' ? dt : NaN; S[IN_T] = typeof t === 'number' ? t : NaN;
    return run(B, audio);
  }
  return { o, step, reset };
}
