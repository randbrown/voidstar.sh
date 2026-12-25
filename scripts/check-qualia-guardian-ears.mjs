// The Guardian quale's ears (src/lib/qualia/fx/guardian/brain.js), played music
// and held to what they promise: the tempo and the beat found within seconds
// and kept, through breaks, stalls and changes of volume; the kicks heard as
// they fall; the drop heard where the music has one and nowhere else; a beat
// grid that never steps back or jumps; no beat where there is none; the same at
// any frame rate and on every source the app has; nothing allocated per step.
//
//   node scripts/check-qualia-guardian-ears.mjs          the essentials, half a minute, one line
//   node scripts/check-qualia-guardian-ears.mjs --full   every genre, tempo, mix and source, with tables (minutes)
//   … -v            the tables of what was run, and every failure (not only the first 40)
//   … --only=A,C    some sections
// Exit code 1 if anything fails.
//
// The music is made here, as sound: kicks that sweep and click, bass lines
// between them, claps, hats and chords, programmed as the genres commonly are;
// as mixed, mastered loud (everything against a limiter), or played in a room
// and heard by a phone. It reaches the ears the way it does in the app: through
// a copy of the browser's analyser and of the app's frame loop. That matters.
// Ears that only have to follow neat envelopes are easily written, and hear
// next to nothing of a mastered club track.
//
// Sections: A club music · B frame rates · C tempi · D sound without a beat · E what happens in a night (stalls,
// another track, the volume, half time, silence) · J breaks (what plays on in them, how long they are) · K what comes
// after the music · F spectrum · G robustness · H allocation (read off the source; with --full also measured, in a
// process of its own) · I what the picture hears.
//
// What is known not to work, and so is not asked for here: in a squashed mix a bass as loud as the kick hides
// some of the kicks and is taken for others (LEEWAY, below), and with nothing else to go by the beat may be counted
// from the off-beat until the first break. So may music whose kicks mostly avoid the beat (an electro 1, 2-and,
// 3-and), and a break of drum'n'bass, which may be told at half its tempo as well. Hats alone, in sixteenths, may
// be told at some other multiple of them. Of a kick faster than 185 every other one is heard.
import { readFileSync } from 'node:fs';
import v8 from 'node:v8';
import vm from 'node:vm';
import inspector from 'node:inspector';
import { PerformanceObserver } from 'node:perf_hooks';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { NSPEC } from '../src/lib/qualia/fx/guardian/kit.js';
import { makeBrain } from '../src/lib/qualia/fx/guardian/brain.js';
import { makeSenses } from '../src/lib/qualia/fx/guardian/senses.js';

const ARGS = process.argv.slice(2), FULL = ARGS.includes('--full'), VERBOSE = FULL || ARGS.includes('-v'), PROBE = ARGS.includes('--alloc-probe');
const ONLY = ARGS.filter((a) => a.startsWith('--only=')).flatMap((a) => a.slice(7).split(','));
const want = (id) => !PROBE && (!ONLY.length || ONLY.includes(id));
const say = (s) => { if (VERBOSE) console.log(s); };
const fails = [];
const fail = (where, what) => { fails.push(`${where}: ${what}`); };
const source = (file) => readFileSync(new URL(`../src/lib/qualia/${file}`, import.meta.url), 'utf8');

// ── the music ────────────────────────────────────────────────────────────────
const SR = 48000, TAU = 2 * Math.PI, LEAD = 0.08;              // (LEAD: s of silence before the first beat)
let noise = 1;
const white = () => { noise = (noise * 16807) % 2147483647; return noise / 1073741823.5 - 1; };

// Voices: each adds itself to the buffer b, from t seconds on.
// A kick: the pitch falls fast and stays, the body holds and dies away, a click on top.
function kick(b, t, amp = 0.95, { f0 = 170, f1 = 46, sweep = 0.024, dur = 0.30, click = 0.25, drive = 0 } = {}) {
  const i0 = Math.round(t * SR), n = Math.min(Math.round(dur * 1.6 * SR), b.length - i0), hold = 0.15 * dur;
  let ph = 0;
  for (let i = 0; i < n; i++) {
    const x = i / SR;
    ph += TAU * (f1 + (f0 - f1) * Math.exp(-x / sweep)) / SR;
    let y = Math.sin(ph) * (x < hold ? 1 : Math.exp(-(x - hold) * 3.5 / dur));
    if (drive) y = Math.tanh(y * drive) * (1 - Math.max(0, x - dur * 0.9) / (dur * 0.2));
    if (x < 0.03) y += click * white() * Math.exp(-x / 0.004);
    b[i0 + i] += amp * y;
  }
}
// A clap or a hat: noise through a band pass or a high pass.
function hiss(b, t, amp, dur, type, fc, q = 0.7) {
  const w = TAU * fc / SR, al = Math.sin(w) / (2 * q), cw = Math.cos(w), a0 = 1 + al, a1 = -2 * cw / a0, a2 = (1 - al) / a0;
  const b0 = (type === 'hp' ? (1 + cw) / 2 : al * q) / a0, b1 = type === 'hp' ? -(1 + cw) / a0 : 0, b2 = type === 'hp' ? b0 : -b0;
  const i0 = Math.round(t * SR), len = Math.round(dur * SR), n = Math.min(len, b.length - i0), fade = Math.pow(0.0008, 1 / len);
  let x1 = 0, x2 = 0, y1 = 0, y2 = 0, e = 1.6 * amp;
  for (let i = 0; i < n; i++, e *= fade) {
    const x = white(), y = b0 * x + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2;
    x2 = x1; x1 = x; y2 = y1; y1 = y; b[i0 + i] += e * y;
  }
}
// A note: a saw (or a square) through a low pass that closes, or wobbles, while it is held.
function note(b, t, f, dur, amp, cut, { square = false, rel = 0.02, fall = 0.35, wob = 0 } = {}) {
  const i0 = Math.round(t * SR), n = Math.min(Math.round((dur + rel) * SR), b.length - i0), df = f / SR;
  let lo = 0, bp = 0, p = 0, k = 0;
  for (let i = 0; i < n; i++) {
    const x = i / SR;
    if ((i & 63) === 0) {
      const c = wob ? cut * (0.35 + 0.65 * (0.5 - 0.5 * Math.cos(TAU * wob * x))) : cut * Math.pow(fall, Math.min(1, x / dur));
      k = 2 * Math.sin(Math.PI * Math.min(0.24, c / SR));
    }
    lo += k * bp;
    bp += k * ((square ? (p < 0.5 ? 1 : -1) : 2 * p - 1) - lo - bp / 0.8);
    p += df; if (p >= 1) p -= 1;
    b[i0 + i] += amp * lo * (x < 0.006 ? x / 0.006 : 1) * (x > dur ? 1 - (x - dur) / rel : 1);
  }
}

// The genres, a bar in sixteenths. bass: where its notes start; len: how long they are, in sixteenths; drop: a busier
// line after the break; duck: how far the bass makes room for the kick; pad, arp: chords, held and broken.
const FOUR = [0, 4, 8, 12], OFF = [2, 6, 10, 14], REST = [1, 2, 3, 5, 6, 7, 9, 10, 11, 13, 14, 15];
const GENRES = {
  house: { bpm: [120, 124, 128], kick: FOUR, clap: [4, 12], hat: OFF, bass: OFF, drop: [2, 3, 6, 7, 10, 11, 14, 15], len: 1.6, cut: 420, amp: 0.36, pad: 0.028 },
  techno: { bpm: [128, 136, 140], kick: FOUR, clap: [4, 12], hat: OFF, tick: [1, 3, 5, 7, 9, 11, 13, 15], bass: REST, len: 0.8, cut: 260, amp: 0.30, pad: 0.015, duck: 0.6 },
  psy: { bpm: [138, 142, 145], kick: FOUR, clap: [4, 12], hat: OFF, bass: REST, len: 0.55, cut: 700, amp: 0.42, duck: 0.2, drum: { f0: 220, f1: 50, sweep: 0.01, dur: 0.16, click: 0.5 } },
  trance: { bpm: [130, 134, 138], kick: FOUR, clap: [4, 12], hat: OFF, bass: OFF, len: 1.2, cut: 520, amp: 0.40, pad: 0.04, duck: 0.7, arp: 0.06 },
  techhouse: { bpm: [122, 125, 128], kick: FOUR, clap: [4, 12], hat: OFF, tick: [3, 7, 11, 15], bass: [0, 3, 6, 10, 11, 14], len: 1, cut: 300, amp: 0.34, square: true },
  hardstyle: { bpm: [145, 150, 155], kick: FOUR, clap: [4, 12], hat: OFF, bass: OFF, len: 1.4, cut: 600, amp: 0.30, pad: 0.03, duck: 0.8, drum: { f0: 260, f1: 55, sweep: 0.016, dur: 0.34, drive: 6, click: 0.35 } },
  minimal: { bpm: [122, 126, 133], kick: FOUR, clap: [4, 12], hat: OFF },
  dnb: { bpm: [170, 174], kick: [0, 10], clap: [4, 12], tick: [0, 2, 4, 6, 8, 10, 12, 14], bass: [0, 6, 10], len: 3.6, cut: 340, amp: 0.30, pad: 0.02, duck: 0.4, octaves: [1, 0.5] },
  rock: { bpm: [96, 112, 124], kick: [0, 8, 10], clap: [4, 12], tick: [0, 2, 4, 6, 8, 10, 12, 14], bass: [0, 2, 4, 6, 8, 10, 12, 14], len: 1.7, cut: 420, amp: 0.26, pad: 0.02 },
};
const ROOTS = [55, 43.65, 49, 41.2], CHORDS = [[220, 261.6, 329.6], [174.6, 220, 261.6], [196, 246.9, 293.7], [164.8, 196, 246.9]];

// What becomes of a mix. loud: chords all over it, then a hard, fast limiter with make-up gain, and a clipper.
// room: no low end, a second of reverberation, quiet, some hiss.
function master(b) {
  const T = 0.32, R = 6, rel = Math.exp(-1 / (0.070 * SR)), att = Math.exp(-1 / (0.0015 * SR));
  let env = 0;
  for (let i = 0; i < b.length; i++) {
    const a = Math.abs(b[i]);
    env = a + (env - a) * (a > env ? att : rel);
    b[i] = Math.tanh(2.2 * (env > T ? (T + (env - T) / R) / env : 1) * b[i]);
  }
}
function room(b) {
  const pole = (type, fc) => {
    const k = 1 - Math.exp(-TAU * fc / SR);
    for (let pass = 0; pass < 2; pass++) { let y = 0; for (let i = 0; i < b.length; i++) { y += k * (b[i] - y); b[i] = type === 'hp' ? b[i] - y : y; } }
  };
  pole('hp', 110); pole('lp', 9000);
  const taps = [];
  let e = 0;
  for (let k = 0; k < 40; k++) { const d = 0.003 + 0.33 * Math.pow((white() + 1) / 2, 1.4), a = white() * Math.exp(-6.9 * d / 0.55); taps.push([Math.round(d * SR), a]); e += a * a; }
  const g = Math.sqrt(0.8 / e), dry = b.slice();
  for (const [d, a] of taps) for (let i = d, ga = g * a; i < b.length; i++) b[i] += ga * dry[i - d];
  for (let i = 0; i < b.length; i++) b[i] = 0.28 * b[i] + 0.0012 * white();
}

// A track: bars of groove, of a break without the kick, and of drop. In the break there are chords, and a roll of claps
// that quickens, or else what is kept of the groove: any of 'bass hat tick clap'. `roll`: over that many bars of it, up
// to the drop, a snare that quickens and grows as loud as the kick, with a body of its own at 190 Hz. `riser`: noise that
// opens and swells all through the break, to that level.
function track(genre, bpm, { bars = [8, 4, 4], mix = 'clean', gain = 1, keep = null, roll = 0, riser = 0 } = {}) {
  const g = GENRES[genre], [nG, nB, nD] = bars, s16 = 15 / bpm, secs = LEAD + (nG + nB + nD) * 16 * s16 + 0.3;
  const drums = new Float32Array(Math.ceil(secs * SR)), rest = new Float32Array(drums.length), kicks = [], claps = [];
  noise = 22222;
  for (let st = 0; st < (nG + nB + nD) * 16; st++) {
    const t = LEAD + st * s16, s = st % 16, bar = st >> 4, chord = (bar >> 1) & 3, away = bar >= nG && bar < nG + nB, drop = bar >= nG + nB;
    if (s === 0 && bar % 2 === 0) {
      if (g.pad) for (const f of CHORDS[chord]) for (const d of [0.9965, 1.004]) note(rest, t, f * d, 31 * s16, g.pad * (away ? 1.7 : 1), away ? 1100 : 700, { rel: 0.3, fall: 1.6 });
      if (mix === 'loud') for (const f of CHORDS[chord]) for (const d of [0.994, 1, 1.007]) note(rest, t, f * d, 31.6 * s16, 0.035, 3200, { rel: 0.05, fall: 1 });
    }
    if (g.arp) note(rest, t, 2 * CHORDS[chord][st % 3], 0.7 * s16, g.arp, 2600);
    if (away) {
      const q = Math.floor((bar - nG) * 4 / nB);
      if (keep === null && s % (q < 2 ? 4 : q < 3 ? 2 : 1) === 0) hiss(drums, t, 0.10 + 0.05 * q, 0.07, 'bp', 1800 + 250 * q);
    }
    if (away && bar >= nG + nB - roll) {
      const x = 1 - ((nG + nB) * 16 - st) / (roll * 16), a = 0.95 * (0.45 + 0.55 * x);
      if (s % (x < 0.5 ? 4 : x < 0.75 ? 2 : 1) === 0) { kick(drums, t, 0.6 * a, { f0: 330, f1: 190, sweep: 0.012, dur: 0.12 }); hiss(drums, t, 0.5 * a, 0.13, 'bp', 2200, 0.7); }
    }
    const plays = (what) => !away || (keep !== null && keep.includes(what));
    if (!away && g.kick.includes(s)) { kick(drums, t, 0.95, g.drum); kicks.push(t); }
    if (plays('clap') && g.clap.includes(s)) { hiss(drums, t, 0.42, 0.15, 'bp', 1800, 0.8); claps.push(t); }
    if (plays('hat') && g.hat && g.hat.includes(s)) hiss(drums, t, 0.16, 0.12, 'hp', 8000);
    if (plays('tick') && g.tick && g.tick.includes(s)) hiss(drums, t, 0.10, 0.04, 'hp', 9000);
    const line = (drop && g.drop) || g.bass;
    if (plays('bass') && line && line.includes(s)) note(rest, t, ROOTS[chord] * (s === 14 ? 1.5 : 1), s16 * g.len, g.amp * (drop ? 1.15 : 1), g.cut, { square: g.square });
  }
  for (let i = Math.round((LEAD + nG * 16 * s16) * SR), n = riser ? nB * 16 * s16 * SR : 0, i0 = i, y = 0, z = 0; i < i0 + n; i++) {
    const x = (i - i0) / n, c = 1 - Math.exp(-TAU * 300 * Math.pow(25, x) / SR), was = y;
    y += (white() - y) * c; z += (was - z) * c * 0.5; drums[i] += riser * x * x * (y - z);
  }
  // the bass ducks under the kick, then everything into one another
  let env = 0, k = 0;
  for (let i = 0; i < drums.length; i++) {
    if (k < kicks.length && kicks[k] <= i / SR) { env = 1; k++; }
    env *= 0.99985;
    drums[i] = Math.tanh(1.1 * (drums[i] + rest[i] * (1 - (g.duck || 0) * env)));
  }
  if (mix === 'loud') master(drums); else if (mix === 'room') room(drums);
  if (gain !== 1) for (let i = 0; i < drums.length; i++) drums[i] = Math.max(-1, Math.min(1, gain * drums[i]));
  const bar = 16 * s16;
  return { name: `${genre} ${bpm}${mix === 'clean' ? '' : `, ${mix}`}`, sound: drums, secs, bpm, kicks, claps, beatAt: (t) => (t - LEAD) * bpm / 60, octaves: g.octaves || [1],
    drops: nD ? [LEAD + (nG + nB) * bar] : [], away: [LEAD + nG * bar, LEAD + (nG + nB) * bar] };
}
// Anything else: write(b) fills the buffer, and says where the kicks are if there are any.
function piece(name, secs, bpm, write) {
  const sound = new Float32Array(Math.ceil(secs * SR));
  noise = 4711;
  const kicks = write(sound) || [];
  return { name, sound, secs, bpm, kicks, claps: [], beatAt: (t) => (t - LEAD) * bpm / 60, octaves: [1], drops: [], away: null };
}

// ── the app ──────────────────────────────────────────────────────────────────
// How the sound reaches a quale, mirrored from the app. Where that changes,
// this has to follow, or these checks say nothing about it: so the lines it
// was taken from are looked up (section G).
const TAPS = {                                                 // the analysers: samples, and what is kept of one reading in the next
  mic: { fft: 1024, smoothing: 0.4, file: 'audio.js', line: /analyser\.fftSize = 1024;\s*analyser\.smoothingTimeConstant = 0\.40;/ },      // …the rig, the sequencer, a captured tab
  strudel: { fft: 2048, smoothing: 0.5, file: 'strudel-hydra.js', line: /an\.fftSize = 2048;[^]{0,600}?an\.smoothingTimeConstant = 0\.5;/ },
  deck: { fft: 2048, smoothing: 0.8, file: 'audio-file.js', line: /analyser\.fftSize = 2048;\s*bus\.connect/ },                               // (0.8 is what a browser does unasked)
};
const SMOOTH = 0.3;                                            // the app's "react smooth", as it is unless the performer changes it

// An AnalyserNode, as its specification has it: the last samples, a Blackman window, an FFT, some of the last
// reading kept, decibels from -100 to -30 as bytes. And the wave itself, in bytes.
const TABLES = {};
function tables(N) {
  const bits = Math.log2(N), a = (i) => TAU * i / N;
  return (TABLES[N] ||= {
    win: Float64Array.from({ length: N }, (_, i) => 0.42 - 0.5 * Math.cos(a(i)) + 0.08 * Math.cos(2 * a(i))), re: new Float64Array(N), im: new Float64Array(N),
    cos: Float64Array.from({ length: N / 2 }, (_, i) => Math.cos(a(i))), sin: Float64Array.from({ length: N / 2 }, (_, i) => -Math.sin(a(i))),
    rev: Uint16Array.from({ length: N }, (_, i) => { let r = 0; for (let k = 0; k < bits; k++) if (i & (1 << k)) r |= 1 << (bits - 1 - k); return r; }),
  });
}
function makeAnalyser(sound, { fft: N, smoothing }) {
  const { win, re, im, cos, sin, rev } = tables(N), kept = new Float64Array(N / 2), freq = new Uint8Array(N / 2), wave = new Uint8Array(N).fill(128);
  function read(t) {
    const s0 = Math.round(t * SR) - N;
    for (let i = 0; i < N; i++) {
      const x = sound[s0 + i] || 0, v = Math.floor(128 * (1 + x));
      wave[i] = v < 0 ? 0 : v > 255 ? 255 : v; re[rev[i]] = x * win[i]; im[rev[i]] = 0;
    }
    for (let len = 2; len <= N; len *= 2) {
      const h = len / 2, st = N / len;
      for (let i = 0; i < N; i += len) for (let k = 0; k < h; k++) {
        const c = cos[k * st], s = sin[k * st], a = i + k, b = a + h, xr = re[b] * c - im[b] * s, xi = re[b] * s + im[b] * c;
        re[b] = re[a] - xr; im[b] = im[a] - xi; re[a] += xr; im[a] += xi;
      }
    }
    for (let k = 0; k < N / 2; k++) {
      kept[k] = smoothing * kept[k] + (1 - smoothing) * Math.sqrt(re[k] * re[k] + im[k] * im[k]) / N;
      const v = (20 * Math.log10(kept[k] + 1e-30) + 100) * 255 / 70;
      freq[k] = v < 0 ? 0 : v > 255 ? 255 : v;
    }
  }
  return { read, freq, wave };
}
// tick() in audio.js, as far as the ears read what it makes, at most 60 times a second; and frameBody() in core.js:
// the frame cap, "react smooth", a step cut short after a stall. fps: under 60 it is a cap; 'uneven' is a machine
// that takes one to four refreshes over a frame. stalls: [[when, for how long], …].
const mean = (a, lo, hi) => { let s = 0; for (let i = lo; i <= hi; i++) s += a[i]; return s / (hi - lo + 1) / 255; };
function run(sound, secs, onFrame, { tap = 'mic', fps = 60, smooth = SMOOTH, stalls = [] } = {}) {
  const an = makeAnalyser(sound, TAPS[tap]), hz = SR / TAPS[tap].fft, bin = (f) => Math.round(f / hz), off = { active: false, pulse: 0 };
  const frame = { bands: { bass: 0, mids: 0, highs: 0, total: 0 }, beat: off, mids: off, highs: off, rms: 0, spectrum: an.freq, waveform: an.wave };
  const EDGES = { bass: [bin(20), bin(250)], mids: [bin(250), bin(4000)], highs: [bin(4000), bin(12000)] };
  const raf = 1 / (fps > 60 ? fps : 60), gate = fps < 60 ? 1 / fps : 0, slop = Math.min(0.003, raf / 4), tau = smooth * (0.15 + 0.45 * smooth), late = stalls.slice();
  const held = { bass: 0, mids: 0, highs: 0, total: 0, rms: 0 };
  let t = 0, ticked = 0, drawn = 0, s = 5;
  while (t < secs) {
    if (fps === 'uneven') { s = (s * 48271) % 2147483647; t += raf * (1 + s % 4); } else t += raf;
    if (late.length && t >= late[0][0]) t += late.shift()[1];
    if (t - ticked >= 1 / 60 - slop) {
      const dt = Math.min(t - ticked, 0.05), b = frame.bands;
      ticked = t;
      an.read(t);
      const raw = {};
      raw.total = 0;
      for (const k in EDGES) { raw[k] = mean(an.freq, EDGES[k][0], EDGES[k][1]); raw.total += raw[k] / 3; }
      for (const k in b) b[k] += (raw[k] - b[k]) * 0.30;
      let q = 0;
      for (let i = 0; i < an.wave.length; i++) { const v = (an.wave[i] - 128) / 128; q += v * v; }
      frame.rms = Math.sqrt(q / an.wave.length);
      if (tau > 0) {
        const k = 1 - Math.exp(-dt / tau);
        for (const j in b) b[j] = held[j] += (b[j] - held[j]) * k;
        frame.rms = held.rms += (frame.rms - held.rms) * k;
      }
    }
    if (gate && t - drawn < gate - slop) continue;
    const dt = Math.min(t - drawn, Math.max(0.1, 1.5 * gate));
    drawn = t;
    onFrame(frame, dt, t);
  }
}

// ── what every step has to keep to ───────────────────────────────────────────
const UNIT = ['on', 'idle', 'bass', 'mids', 'highs', 'energy', 'level', 'kickEnv', 'kickAmp', 'groove', 'beatConf', 'barPhase', 'build', 'dropEnv', 'calm'];
const COUNTS = ['kickCount', 'beatCount', 'bar', 'phrase', 'dropCount'], BOOLS = ['kick', 'drop'], RING = 4;
const FIELDS = new Set([...UNIT, ...COUNTS, ...BOOLS, 'dt', 'beatPhase', 'bpm', 'period', 'spec', 'kicks', 'kickAmps']);
const P_LO = 60 / 188 - 1e-9, P_HI = 60 / 77 + 1e-9;           // s: the longest and the shortest beat there is
function rangeError(o) {
  for (const k of UNIT) if (!(o[k] >= 0 && o[k] <= 1)) return `${k} = ${o[k]}`;
  for (const k of COUNTS) if (!(o[k] >= 0 && Number.isInteger(o[k]))) return `${k} = ${o[k]}`;
  for (const k of BOOLS) if (typeof o[k] !== 'boolean') return `${k} is ${typeof o[k]}`;
  if (!(o.dt >= 0 && o.dt <= 1.5)) return `dt = ${o.dt}`;
  if (!(o.beatPhase >= 0 && o.beatPhase < 1)) return `beatPhase = ${o.beatPhase}`;
  if (!(o.period >= P_LO && o.period <= P_HI && 60 / o.bpm >= P_LO && 60 / o.bpm <= P_HI)) return `period = ${o.period}, bpm = ${o.bpm}`;
  if (Math.abs(o.on + o.idle - 1) > 1e-9) return `on + idle = ${o.on + o.idle}`;
  for (let i = 0; i < NSPEC; i++) if (!(o.spec[i] >= 0 && o.spec[i] <= 1)) return `spec[${i}] = ${o.spec[i]}`;
  for (let i = 0; i < RING; i++) if (!(o.kicks[i] >= 0 && o.kicks[i] <= 30 && o.kickAmps[i] >= 0 && o.kickAmps[i] <= 1) || (i && o.kicks[i] < o.kicks[i - 1])) return `kicks = ${Array.from(o.kicks)}, strengths ${Array.from(o.kickAmps)}`;
  for (const k in o) if (!FIELDS.has(k)) return `a field that is not documented: ${k}`;
  return null;
}
let audited = 0;
function makeAudit(where) {
  let p = null, first = 0, told = 0;
  const bad = (what, t) => { if (told++ < 3) fail(where, `${what} (at ${t.toFixed(3)} s)`); };
  audited++;
  return (o, t) => {
    const e = rangeError(o), pos = o.beatCount + o.beatPhase, bar = 4 * (o.bar + o.barPhase);
    if (e) bad(e, t);
    if (p) {
      const h = o.dt, d = pos - p.pos, most = 2.02 * h / Math.min(p.period, o.period) + 1e-6;
      // the grid: never back, never a jump, never a stall (its speed stays within 0.4 … 2 times what it should be)
      if (d < -1e-9 || d > most || d < 0.39 * h / Math.max(p.period, o.period) - 1e-6) bad(`the beat moved ${d.toFixed(4)} in ${(1000 * h).toFixed(0)} ms`, t);
      if (bar - p.at < -1e-6 || bar - p.at > 1.76 * most) bad(`the bar moved ${(bar - p.at).toFixed(4)} beats in ${(1000 * h).toFixed(0)} ms`, t);
      for (const k of COUNTS) if (o[k] < p[k]) bad(`${k} went down`, t);
      if (o.kick !== (o.kickCount !== p.kickCount) || o.drop !== (o.dropCount !== p.dropCount)) bad('a flag and its count disagree', t);
      if (o.kick && !(o.kicks[0] <= h + 1e-6)) bad(`a kick did not reach the ring (${o.kicks[0]})`, t);
      if ((!o.kick && o.kickEnv > p.kickEnv + 1e-9) || (!o.drop && o.dropEnv > p.dropEnv + 1e-9)) bad('an envelope rose without its event', t);
      // smooth things are smooth: no step larger than their fastest time constant allows
      const slow = (k, T) => { const v = Math.abs(o[k] - p[k]), lim = 1.02 * (1 - Math.exp(-h / T)) + 1e-6; if (v > lim) bad(`${k} stepped by ${v.toFixed(3)} in ${(1000 * h).toFixed(0)} ms`, t); };
      slow('on', 0.12); slow('build', 0.35); slow('calm', 0.35); if (t - first > 4) slow('level', 4);
    } else first = t;
    p = { pos, at: bar, period: o.period, kickEnv: o.kickEnv, dropEnv: o.dropEnv, on: o.on, build: o.build, calm: o.calm, level: o.level };
    for (const k of COUNTS) p[k] = o[k];
  };
}

// ── how the ears did ─────────────────────────────────────────────────────────
const SETTLED = 8;                                             // s after which the tempo and the beat are held to
const wrap = (x) => x - Math.round(x);
/** The ears on a piece of music whose beat is known. */
function listen(tr, cfg = {}, brain = makeBrain()) {
  const audit = makeAudit(`${tr.name} (${cfg.tap || 'mic'}, ${cfg.fps || 60} fps)`), secs = cfg.secs || tr.secs - 0.1, P = 60 / tr.bpm;
  const r = { n: 0, right: 0, on: 0, sure: 0, wrong: 0, held: null, kicks: [], drops: [], build: 0, stray: 0, trust: 1, hush: false, top: 0, calm: 0, late: 0, phrase: 0, made: 0, brain };
  let since = null;
  run(tr.sound, secs, (f, dt, t) => {
    const o = brain.step(f, dt, t);
    audit(o, t);
    if (o.kick && o.kickAmp > 0.5) r.kicks.push(t - o.kicks[0]);
    if (o.drop) r.drops.push(t);
    // m: how many of its beats there are to one of the music's (1, or an octave that is allowed)
    const q = o.bpm / tr.bpm, m = tr.octaves.find((x) => Math.abs(q / x - 1) < 0.02) || 0, sure = o.beatConf >= 0.5;
    const pos = o.beatCount + o.beatPhase, e = !m ? 9 : m < 1 ? Math.abs(wrap(pos / m - tr.beatAt(t))) * P : Math.abs(wrap(pos - m * tr.beatAt(t))) * P / m;
    if (m && sure && e < 0.06) { since ??= t; if (r.held === null && t - since > 1) r.held = since; } else since = null;
    if (o.beatConf > r.top) r.top = o.beatConf;
    if (r.drops.length === 1 && tr.drops.length) r.phrase = 16 * wrap((4 * (o.bar + o.barPhase) - tr.beatAt(t) + tr.beatAt(tr.drops[0])) / 16);
    if (tr.away && t > tr.away[0] + 2 && t < tr.away[1]) { r.build = Math.max(r.build, o.build); r.trust = Math.min(r.trust, o.beatConf); if (o.on < 0.9) r.hush = true; }
    else if (t > 4 && (!tr.away || t < tr.away[0] || t > tr.away[1] + 1.5)) r.stray = Math.max(r.stray, o.build);
    if (t < SETTLED) return;
    r.n++; r.calm += o.calm;
    if (m) r.right++; else if (sure) r.wrong++;
    if (sure) r.sure++;
    if (e < 0.045) r.on++;
  }, cfg);
  // heard: how many of the music's kicks; real: how many of ours were one (or a clap: a hit like any other)
  const among = (x, list) => list.some((y) => x > y - 0.025 && x < y + 0.08), then = (x) => x > SETTLED && x < secs - 0.2;
  const K = tr.kicks.filter(then), ours = r.kicks.filter(then);
  r.heard = K.length ? K.filter((k) => ours.some((x) => x > k - 0.025 && x < k + 0.08)).length / K.length : 1;
  r.real = ours.length ? ours.filter((x) => among(x, tr.kicks) || among(x, tr.claps)).length / ours.length : 1;
  // late: how long after a kick it is told, on average (s); phrase: how far the phrases are, in the end, from being counted from the drop (beats)
  // made: how many kicks were made up in the break (once the last has died away, and up to the first that comes)
  if (tr.away) r.made = r.kicks.filter((x) => x > tr.away[0] + 0.4 && x < tr.away[1] - 0.04).length;
  const d = ours.flatMap((x) => tr.kicks.filter((k) => x > k - 0.025 && x < k + 0.08).map((k) => x - k)); r.late = d.length ? d.reduce((a, x) => a + x, 0) / d.length : 0;
  for (const k of ['right', 'on', 'sure', 'wrong', 'calm']) r[k] /= r.n;
  return r;
}
const pc = (x) => `${Math.round(100 * x)}%`, s1 = (x) => (x === null ? '-' : x.toFixed(1));
const row = (name, r) => say(`    ${name.padEnd(38)} tempo ${pc(r.right).padStart(4)}  beat ${pc(r.on).padStart(4)}  held from ${s1(r.held).padStart(4)} s  kicks ${pc(r.heard).padStart(4)}, real ${pc(r.real).padStart(4)}, ${(1000 * r.late).toFixed(0).padStart(2)} ms late  drops ${r.drops.map(s1).join(' ') || '-'}  build ${r.build.toFixed(2)} (groove ${r.stray.toFixed(2)})  trust in the break ${r.trust.toFixed(2)}${r.made ? `, ${r.made} kicks made up there` : ""}`);
/** …held to: the least there may be of each (held: s, the latest; stray: the most; lag: s by which kicks are told late on average, the most; late: s after which a drop is told at the latest; made: kicks that are told in the break, the most; missing: one may go unheard, but none is made up). */
function hold(where, tr, r, { right = 0.98, on = 0.9, held = 6, heard = 0.8, real = 0.8, stray = 0.2, build = 0.35, trust = 0.5, lag = 0.025, early = 0.03, late = 0.15, made = 99, missing = false } = {}) {
  if (!(r.right >= right)) fail(where, `the tempo is right ${pc(r.right)} of the time (${r.brain.o.bpm.toFixed(1)} at the end, for ${tr.bpm})`);
  if (!(r.on >= on)) fail(where, `on the beat ${pc(r.on)} of the time`);
  if (!(r.held !== null && r.held <= held)) fail(where, `the beat is held from ${s1(r.held)} s on, not within ${held}`);
  if (!(r.heard >= heard)) fail(where, `${pc(r.heard)} of the kicks heard`);
  if (!(r.real >= real)) fail(where, `${pc(r.real)} of what was heard as a kick was a hit`);
  if (!(r.stray <= stray)) fail(where, `a build (${r.stray.toFixed(2)}) in the middle of a groove`);
  // (a break so quiet that it counts as silence is another matter: there the count is let go, and the idle clock takes over)
  if (tr.drops.length && !r.hush && !(r.build >= build)) fail(where, `the break builds up to ${r.build.toFixed(2)} only`);
  if (tr.drops.length && !r.hush && !(r.trust >= trust)) fail(where, `the beat is let go in the break (trust ${r.trust.toFixed(2)})`);
  if (!(r.made <= made)) fail(where, `${r.made} kicks are made up in the break`);
  if (!(r.late <= lag)) fail(where, `kicks are told ${(1000 * r.late).toFixed(0)} ms late`);
  if (r.drops.length && Math.abs(r.drops[0] - tr.drops[0]) < 0.15 && tr.octaves.length === 1 && Math.abs(r.phrase) > 0.35) fail(where, `the phrases are counted from ${r.phrase.toFixed(1)} beats off the drop`);
  const at = (t) => tr.drops.some((d) => t > d - early && t < d + late);
  if (!r.drops.every(at) || (missing ? r.drops.length > tr.drops.length : r.drops.length !== tr.drops.length)) fail(where, `drops at ${r.drops.map((t) => t.toFixed(2)).join(', ') || 'none'}, played at ${tr.drops.map((t) => t.toFixed(2)).join(', ') || 'none'}`);
}

// ── A · club music ───────────────────────────────────────────────────────────
// Eight bars of groove, a break of four that builds up, and the drop: the tempo within 2%, the beat within 45 ms
// and held within seconds, the kicks, the drop when it falls and no other, a build in the break and none in the groove.
const LEEWAY = {                                               // (what a squashed mix takes away: see the top)
  'house loud': { real: 0.65 }, 'psy loud': { real: 0.7 }, 'techhouse loud': { heard: 0.4, real: 0.3 }, 'rock loud': { heard: 0.65 },
  'dnb loud': { held: 10, real: 0.7, build: 0.04, missing: true }, 'dnb room': { on: 0.7, lag: 0.05 },
};
// The deck's analyser holds 43 ms of the wave, of which only the newest half may count. (Some kicks swell up, or a room blurs them.)
const lagOf = (g, mix, tap) => (mix === 'room' || ['minimal', 'techhouse', 'hardstyle', 'dnb', 'rock'].includes(g) ? 0.04 : tap === 'deck' ? 0.017 : 0.025);
if (want('A')) {
  say('\nA · club music: a groove, a break, the drop');
  const L = [];
  if (FULL) for (const mix of ['clean', 'loud', 'room']) for (const g in GENRES) for (const bpm of GENRES[g].bpm) L.push([g, bpm, mix, Object.keys(TAPS)]);
  else L.push(['house', 124, 'clean', ['mic', 'deck']], ['trance', 138, 'clean', ['strudel']], ['psy', 142, 'loud', ['deck']], ['techno', 136, 'loud', ['mic']], ['dnb', 170, 'room', ['mic']], ['rock', 112, 'loud', ['deck']], ['house', 124, 'loud', ['mic']], ['minimal', 122, 'room', ['deck']]);
  for (const [g, bpm, mix, taps] of L) {
    const tr = track(g, bpm, { mix });
    for (const tap of taps) { const r = listen(tr, { tap }), where = `A · ${tr.name}, ${tap}`; row(`${tr.name}, ${tap}`, r); hold(where, tr, r, { lag: lagOf(g, mix, tap), ...LEEWAY[`${g} ${mix}`] }); }
  }
}

// ── B · frame rates ──────────────────────────────────────────────────────────
// A frame cap, a fast display, a machine that stutters: the same beat, the same drop. (Where frames are few, a
// kick may fall between two, and if it is the first after a break the drop is told with the next; and the beat is a
// little less sure.)
if (want('B')) {
  say('\nB · the same music at other frame rates');
  const RATES = [[144, { lag: 0.025 }], ['uneven', { heard: 0.7, real: 0.65, lag: 0.04 }], [30, { heard: 0.7, real: 0.65, late: 1.2, stray: 0.35, lag: 0.035 }], [24, { heard: 0.55, real: 0.45, late: 1.2, lag: 0.045 }], [15, { on: 0.6, held: 9, heard: 0.6, real: 0.6, late: 1.2, lag: 0.06 }]];
  for (const [g, bpm, mix] of FULL ? [['house', 124, 'clean'], ['trance', 138, 'loud'], ['rock', 112, 'room'], ['psy', 145, 'clean']] : [['house', 124, 'clean']]) {
    const tr = track(g, bpm, { mix });
    for (const [fps, limits] of RATES) { const r = listen(tr, { fps }); row(`${tr.name}, ${fps}${fps === 'uneven' ? ' frames' : ' fps'}`, r); hold(`B · ${tr.name}, ${fps} fps`, tr, r, limits); }
  }
}

// ── C · tempi, and other beats ───────────────────────────────────────────────
const beats = (secs, bpm, f) => { for (let k = 0, t = LEAD; t < secs - 0.4; t = LEAD + ++k * 60 / bpm) f(t, k, 60 / bpm); };
const chord = (b, t, root, dur, amp, cut = 900, o = {}) => { for (const k of [1, 1.189, 1.498, 2.004]) note(b, t, root * k, dur, amp, cut, { fall: 0.8, rel: 0.4, ...o }); };
if (want('C')) {
  say('\nC · a kick alone, from slow to fast (a tempo outside 80 … 180 is told as its double or half: from 190 on, every other kick)');
  for (const bpm of FULL ? Array.from({ length: 34 }, (_, i) => 66 + 4 * i) : [70, 84, 100, 118, 132, 156, 176]) {
    const tr = piece(`kick at ${bpm}`, 16, bpm, (b) => { const K = []; beats(16, bpm, (t) => { kick(b, t, 0.7); K.push(t); }); return K; }), r = listen({ ...tr, octaves: [1, 2, 0.5] });
    row(tr.name, r); hold(`C · ${tr.name}`, tr, r, { on: 0.97, held: 5.5, heard: bpm < 185 ? 0.97 : 0.45, real: 0.97 });
  }
  say('    …and other beats');
  const OTHER = [
    ['kick and clap in turn, hats', 95, (b) => { const K = []; beats(24, 95, (t, k, P) => { if (k % 2) hiss(b, t, 0.35, 0.12, 'bp', 1700); else { kick(b, t, 0.7); K.push(t); } for (const q of [0, 0.5]) hiss(b, t + q * P, 0.1, 0.04, 'hp', 8000); }); return K; }, {}],
    ['a clap on 2 and 4, no kick', 120, (b) => { beats(24, 120, (t, k) => { if (k % 2) hiss(b, t, 0.35, 0.12, 'bp', 1700); }); }, { real: 0 }],
    ['a waltz', 150, (b) => { const K = []; beats(24, 150, (t, k) => { if (k % 3) hiss(b, t, 0.2, 0.08, 'bp', 2500); else { kick(b, t, 0.7); K.push(t); } }); return K; }, { right: 0.9, on: 0.85, held: 9, real: 0 }],
    ['a strummed guitar', 104, (b) => { beats(24, 208, (t, k, P) => { if ([1, 0, 1, 1, 0, 1, 1, 1][k % 8]) for (const f of [110, 165, 220, 277, 330]) note(b, t + 0.006 * (1 + white()), f * [1, 0.89, 1.19, 0.79][(k >> 3) % 4], 1.6 * P, k % 2 ? 0.05 : 0.08, 2400, { fall: 0.15 }); }); }, { right: 0.9, on: 0.85, held: 9, real: 0 }],
  ];
  for (const [name, bpm, write, limits] of FULL ? OTHER : OTHER.slice(0, 2)) { const tr = piece(name, 24, bpm, write), r = listen({ ...tr, octaves: [1, 2, 0.5] }); row(name, r); hold(`C · ${name}`, tr, r, limits); }
  // a band that is no clock: from 118 to 124 bpm in 40 s, every hit up to 10 ms early or late
  {
    const at = [LEAD], rate = (t) => 118 + 6 * t / 40;
    while (at[at.length - 1] < 40) at.push(at[at.length - 1] + 60 / rate(at[at.length - 1]));
    const tr = piece('a loose band, 118 to 124', 40, 121, (b) => { const K = []; for (let k = 0; k < at.length - 1; k++) { const j = () => at[k] + 0.01 * white(); if (k % 2) hiss(b, j(), 0.35, 0.14, 'bp', 1600); else { K.push(Math.max(0, j())); kick(b, K[K.length - 1], 0.65); } for (const q of [0, 0.5]) hiss(b, j() + q * (at[k + 1] - at[k]), 0.1, 0.05, 'hp', 8000); } return K; });
    tr.beatAt = (t) => { let i = 0; while (i < at.length - 2 && at[i + 1] <= t) i++; return i + (t - at[i]) / (at[i + 1] - at[i]); };
    let far = 0, n = 0;
    const b = makeBrain(), audit = makeAudit('C · a loose band');
    run(tr.sound, 39.5, (f, dt, t) => { const o = b.step(f, dt, t); audit(o, t); if (t < SETTLED) return; n++; if (!(Math.abs(o.bpm / rate(t) - 1) < 0.03 && Math.abs(wrap(o.beatCount + o.beatPhase - tr.beatAt(t))) < 0.12 && o.beatConf >= 0.5)) far++; });
    say(`    a loose band, 118 to 124 bpm: with it ${pc(1 - far / n)} of the time`);
    if (far > 0.1 * n) fail('C · a loose band', `the beat is lost ${pc(far / n)} of the time`);
  }
}

// ── D · sound without a beat ─────────────────────────────────────────────────
// No trust in a grid that is not there, no drop, no build; and it is calm. (Not a moment's trust in noise and hum.
// But syllables are nearly even now and then, and so is the beating between the notes of a chord.)
if (want('D')) {
  say('\nD · sound without a beat');
  const S = 24, u = () => 0.5 + 0.5 * white();
  const L = [
    ['a chord every 4 s', (b) => { for (let t = 0.1, i = 0; t < S; t += 4, i++) chord(b, t, [110, 98, 130, 87][i % 4], 3.9, 0.05); }],
    ['chords at odd times', (b) => { for (let t = 0.1, d; t < S; t += d) { d = 1.5 + 4 * u(); chord(b, t, 80 + 80 * u(), d, 0.05); } }],
    ['noise', (b) => { for (let i = 0; i < b.length; i++) b[i] = 0.1 * white(); }, 0],
    ['a hum', (b) => { for (let i = 0; i < b.length; i++) b[i] = 0.3 * Math.sin(TAU * 100 * i / SR); }, 0],
    ['held notes', (b) => { for (let t = 0.1, d; t < S; t += d) { d = 2 + 3 * u(); note(b, t, 80 + 80 * u(), d, 0.2, 1200, { fall: 0.7 }); } }],
    ['something like speech', (b) => { for (let t = 0.1, d; t < S; t += d + (u() < 0.15 ? 0.3 + 0.6 * u() : 0.02 + 0.05 * u())) { d = 0.08 + 0.18 * u(); note(b, t, 110 + 60 * u(), d, 0.15 + 0.15 * u(), 1200 + 1500 * u(), { fall: 0.6 }); if (u() < 0.5) hiss(b, t, 0.1, 0.06, 'hp', 4000); } }],
    ['drums struck at random', (b) => { for (let t = 0.1; t < S; t += 0.12 - 0.35 * Math.log(1.0001 - u())) if (u() < 0.5) kick(b, t, 0.6); else hiss(b, t, 0.3, 0.12, 'bp', 1800); }],
  ];
  for (const [name, write, most = 0.15] of L) for (const tap of FULL ? Object.keys(TAPS) : ['mic']) {
    const tr = piece(name, S, 120, write), r = listen(tr, { tap });
    say(`    ${`${name}, ${tap}`.padEnd(38)} a beat is trusted ${pc(r.sure).padStart(4)} of the time (≤ ${r.top.toFixed(2)})   build ≤ ${r.stray.toFixed(2)}   calm ${r.calm.toFixed(2)}   drops ${r.drops.length}`);
    if (r.sure > most) fail(`D · ${name}, ${tap}`, `a beat is trusted ${pc(r.sure)} of the time`);
    if (r.stray > 0.1 || r.drops.length) fail(`D · ${name}, ${tap}`, `a build of ${r.stray.toFixed(2)}, ${r.drops.length} drops`);
    if (r.calm < 0.75) fail(`D · ${name}, ${tap}`, `it is not calm (${r.calm.toFixed(2)})`);
  }
}

// ── E · what happens in a night ──────────────────────────────────────────────
if (want('E')) {
  say('\nE · what happens in a night');
  // a frame that takes a second is nothing; after a longer one the beat is found again (the app cuts the step short, the clock tells)
  const flat = track('house', 124, { bars: [14, 0, 0] });
  for (const gap of [0.3, 1.2, 2.5]) {
    const b = makeBrain(), audit = makeAudit(`E · a stall of ${gap} s`); let least = 1, back = null, wrong = 0;
    run(flat.sound, 24, (f, dt, t) => {
      const o = b.step(f, dt, t), good = o.beatConf >= 0.5 && Math.abs(wrap(o.beatCount + o.beatPhase - flat.beatAt(t))) < 0.1;
      audit(o, t);
      if (t > 12 + gap) { if (o.beatConf < least) least = o.beatConf; if (!good) back = null; else back ??= t - 12 - gap; if (o.beatConf >= 0.5 && !good) wrong += dt; }
    }, { stalls: [[12, gap]] });
    say(`    a stall of ${gap} s: least trust ${least.toFixed(2)}, on the beat again after ${s1(back)} s, trust in a wrong one for ${s1(wrong)} s`);
    if (back === null || back > (gap < 2 ? 0.1 : 4) || wrong > 0.3) fail(`E · a stall of ${gap} s`, `the beat is back after ${s1(back)} s; for ${s1(wrong)} s a wrong one was trusted`);
  }
  // one track, and another at once (at much the same tempo it takes longest: the beat has to say for some time that it is elsewhere)
  for (const [a, b] of FULL ? [[['house', 124], ['techno', 136]], [['techno', 136], ['house', 124]], [['trance', 138], ['trance', 134]], [['dnb', 174], ['house', 124]]] : [[['house', 124], ['techno', 136]]]) {
    const brain = makeBrain(), tr = track(...b, { bars: [12, 0, 0] });
    listen(track(...a, { bars: [8, 0, 0] }), {}, brain);
    const r = listen(tr, {}, brain), where = `E · ${a.join(' ')}, then ${b.join(' ')}`;
    say(`    ${where.slice(4)}: held after ${s1(r.held)} s, drops ${r.drops.length}`);
    if (r.held === null || r.held > 12 || r.drops.length || r.stray > 0.35) fail(where, `held after ${s1(r.held)} s, ${r.drops.length} drops, a build of ${r.stray.toFixed(2)}`);
  }
  // nothing that goes on in a groove is a break or a drop: the volume, half time and back
  const four = (b, bar, P, gain = 1) => { const K = []; for (let q = 0; q < 4; q++) { kick(b, LEAD + (4 * bar + q) * P, 0.7 * gain); K.push(LEAD + (4 * bar + q) * P); if (q % 2) hiss(b, LEAD + (4 * bar + q) * P, 0.35 * gain, 0.12, 'bp', 1700); hiss(b, LEAD + (4 * bar + q + 0.5) * P, 0.12 * gain, 0.05, 'hp', 8000); } return K; };
  const half = (b, bar, P) => { kick(b, LEAD + 4 * bar * P, 0.7); hiss(b, LEAD + (4 * bar + 2) * P, 0.4, 0.15, 'bp', 1700); return [LEAD + 4 * bar * P]; };
  const P = 60 / 128, bars = (n, f) => (b) => { const K = []; for (let k = 0; k < n; k++) K.push(...f(b, k)); return K; };
  for (const [name, f, limits] of [
    ['the volume down 14 dB', (b, k) => four(b, k, P, k < 9 ? 1 : 0.2), { heard: 0.7, stray: 0.4 }], ['the volume up 14 dB', (b, k) => four(b, k, P, k < 9 ? 0.2 : 1), {}],
    ['half time for eight bars', (b, k) => (k > 7 && k < 16 ? half(b, k, P) : four(b, k, P)), { real: 0.8 }],
  ]) { const tr = piece(name, 20 * 4 * P, 128, bars(19, f)), r = listen(tr, {}); row(name, r); hold(`E · ${name}`, tr, r, { stray: 0.35, ...limits }); }
  // a long break with nothing in it but chords: it is counted through. An intro of hats between the beats, then the kick:
  // the beat moves over to it. And grooves with no break at all.
  { const tr = track('house', 124, { bars: [8, 16, 4], keep: '' }), r = listen(tr); row('sixteen bars of chords', r); hold('E · sixteen bars of chords', tr, r, {}); }
  {
    const Q = 60 / 128, tr = piece('hats, then the kick', 24, 128, (b) => { for (let k = 0; k < 50; k++) { hiss(b, LEAD + (k + 0.5) * Q, 0.3, 0.1, 'hp', 6000); if (k >= 12) kick(b, LEAD + k * Q, 0.7); } });
    const b = makeBrain(), audit = makeAudit('E · hats, then the kick'); let over = null;
    run(tr.sound, tr.secs, (f, dt, t) => { const o = b.step(f, dt, t); audit(o, dt, f, t); if (Math.abs(wrap(o.beatCount + o.beatPhase - tr.beatAt(t))) > 0.12) over = null; else over ??= t; });
    say(`    hats between the beats, then the kick at ${(LEAD + 12 * Q).toFixed(1)} s: the beat is the kick's from ${s1(over)} s`);
    if (over === null || over > LEAD + 12 * Q + 6) fail('E · hats, then the kick', `the beat is the kick's from ${s1(over)} s`);
  }
  if (FULL) for (const mix of ['clean', 'loud', 'room']) for (const g in GENRES) {
    const tr = track(g, GENRES[g].bpm[1], { mix, bars: [24, 0, 0] }), r = listen(tr); row(`${tr.name}, no break`, r);
    if (r.drops.length || r.stray > 0.35) fail(`E · ${tr.name}, no break`, `${r.drops.length} drops, a build of ${r.stray.toFixed(2)}`);
  }
  // Silence; music, whose first kick is a drop; it stops: the idle clock takes over, gently, and has the picture to itself,
  // at the music's tempo at first, then at its own; it starts again: a drop, and at the tempo there was
  {
    const a = track('house', 124, { bars: [6, 0, 0] }), n = a.sound.length, first = 4 * SR, sound = new Float32Array(first + 2 * n + 14 * SR), over = (first + n) / SR, again = over + 14 + LEAD;
    sound.set(a.sound, first); sound.set(a.sound, first + n + 14 * SR);
    const b = makeBrain(), audit = makeAudit('E · silence'); let gone = null, idle = 0, soft = 0, slow = 0, kept = 0, back = 0, held = null; const D = [];
    run(sound, sound.length / SR - 0.1, (f, dt, t) => {
      const o = b.step(f, dt, t);
      audit(o, t);
      if (t > over && t < again) { if (o.on < 0.01) gone ??= t - over; if (o.kick && o.on === 0) { idle++; soft = Math.max(soft, o.kickAmp); } slow = o.bpm; if (t < over + 8) kept = o.bpm; }
      if (t > again && t < again + 0.8) back = 60 / o.period;
      if (t > again && o.beatConf >= 0.5 && Math.abs(o.bpm - 124) < 2) held ??= t - again;
      if (o.drop) D.push(t);
    });
    say(`    silence: gone after ${s1(gone)} s, then ${idle} soft kicks (≤ ${soft.toFixed(2)}), at ${kept.toFixed(0)} bpm after 8 s, ${slow.toFixed(0)} by the end; drops at ${D.map((x) => x.toFixed(2)).join(', ')} s, played at ${(first / SR + LEAD).toFixed(2)} and ${again.toFixed(2)}; then at ${back.toFixed(1)} bpm at once, held after ${s1(held)} s`);
    if (gone === null || gone > 4 || idle < 8 || soft > 0.4 || slow > 95 || Math.abs(kept - 124) > 1) fail('E · silence', `gone after ${s1(gone)} s, ${idle} idle kicks up to ${soft.toFixed(2)}, at ${kept.toFixed(0)} bpm, then ${slow.toFixed(0)}`);
    if (D.length !== 2 || Math.abs(D[0] - first / SR - LEAD - 0.03) > 0.06 || Math.abs(D[1] - again - 0.03) > 0.06) fail('E · silence', `drops at ${D.map((x) => x.toFixed(2)).join(', ') || 'none'} s, played at ${(first / SR + LEAD).toFixed(2)} and ${again.toFixed(2)}`);
    if (Math.abs(back - 124) > 1.5 || held === null || held > 3) fail('E · silence', `the music comes back at ${back.toFixed(1)} bpm, held after ${s1(held)} s`);
  }
}
// ── J · breaks ───────────────────────────────────────────────────────────────
// What plays on without the kick is not the kick: not hats, claps or a voice, which are not as deep, nor the bass,
// which is, and in a squashed mix nearly as high, but falls between the beats. And however long the break is, the
// kick that ends it is the drop, on a beat that has been counted through it.
if (want('J')) {
  say('\nJ · breaks: what plays on in them, and how long they are');
  const L = FULL ? ['house', 'techno', 'psy', 'trance'].flatMap((g) => ['clean', 'loud', 'room'].flatMap((mix) => ['bass', 'hat', 'hat tick clap', 'bass hat tick clap'].flatMap((keep) => ['mic', 'deck'].map((tap) => [g, mix, keep, tap]))))
    : [['house', 'loud', 'bass hat clap', 'mic'], ['trance', 'loud', 'bass', 'mic'], ['techno', 'loud', 'hat tick clap', 'deck'], ['psy', 'clean', 'bass', 'mic']];
  for (const [g, mix, keep, tap] of L) {
    const bpm = GENRES[g].bpm[1], tr = track(g, bpm, { bars: [8, 8, 3], mix, keep }), r = listen(tr, { tap }), name = `${tr.name}, ${keep.replaceAll(' ', ', ')} ${keep.includes(' ') ? 'play' : 'plays'} on, ${tap}`;
    row(name, r); hold(`J · ${name}`, tr, r, { on: 0.85, build: 0.28, ...LEEWAY[`${g} ${mix}`], made: 2 });
  }
  // a snare that quickens and grows up to the drop: no hit of it is that drop, and nothing that came of it keeps the drop from
  // being told (but where everything is squashed into one, the last of its hits may be taken for it)
  for (const [g, mix, bars] of FULL ? ['house', 'trance', 'techno', 'psy', 'hardstyle'].flatMap((g) => ['clean', 'loud'].flatMap((mix) => [[8, 8, 3], [8, 16, 3], [8, 4, 3]].map((bars) => [g, mix, bars]))) : [['house', 'clean', [8, 16, 3]], ['techno', 'clean', [8, 8, 3]], ['trance', 'loud', [8, 8, 3]], ['psy', 'clean', [8, 8, 3]]]) {
    const bpm = GENRES[g].bpm[1], tr = track(g, bpm, { bars, mix, keep: '', roll: bars[1] / 2 }), r = listen(tr), name = `${tr.name}, a roll on the snare over ${bars[1] / 2} bars`;
    row(name, r); hold(`J · ${name}`, tr, r, { right: 0.85, on: 0.85, build: 0.3, trust: 0.3, real: 0, stray: 1, early: g === 'techno' && mix === 'loud' ? 1 : 0.03, ...LEEWAY[`${g} ${mix}`] });
  }
  // noise that swells until the mix has no room left: the kick that ends it hardly makes it louder, but it is deep
  // (if it makes it no louder at all, the next one will do)
  for (const [g, mix] of FULL ? ['house', 'trance', 'techno', 'psy', 'hardstyle'].flatMap((g) => [[g, 'clean'], [g, 'loud']]) : [['trance', 'loud'], ['house', 'loud']]) {
    const tr = track(g, GENRES[g].bpm[1], { bars: [8, 8, 3], mix, keep: '', riser: 0.7 }), r = listen(tr), name = `${tr.name}, a riser`;
    row(name, r); hold(`J · ${name}`, tr, r, { on: 0.85, real: 0, stray: 1, late: g === 'psy' && mix === 'loud' ? 0.5 : 0.15, ...LEEWAY[`${g} ${mix}`], made: 2 });
  }
  // two bars and a riser, at a fast tempo: short as it is, it is a break, and the kick that ends it is the drop
  for (const [g, bpm, tap] of FULL ? ['techno', 'trance', 'psy', 'hardstyle'].flatMap((g) => GENRES[g].bpm.flatMap((bpm) => ['mic', 'deck'].map((tap) => [g, bpm, tap]))) : [['trance', 138, 'mic'], ['hardstyle', 155, 'deck']]) {
    const tr = track(g, bpm, { bars: [12, 2, 4], keep: '', riser: 0.7 }), r = listen(tr, { tap }), name = `${tr.name}, two bars and a riser, ${tap}`;
    row(name, r); hold(`J · ${name}`, tr, r, { on: 0.85, build: 0.28, real: 0, stray: 1, made: 2, lag: lagOf(g, 'clean', tap) });
  }
  // stabs between the beats, louder than the chords; a minute and more of chords alone
  for (const [name, bars, stab] of [['stabs between the beats', [8, 8, 4], true], ['a break of thirty-two bars', [8, 32, 3], false]]) {
    const tr = track('house', 124, { bars, keep: '' }), P = 60 / 124, [a, z] = tr.away;
    if (stab) for (let t = a + P / 2, k = 0; t < z - 0.1; t += P, k++) for (const f of CHORDS[(k >> 3) & 3]) note(tr.sound, t, 2 * f, 0.14, 0.11, 3200, { fall: 0.3 });
    const r = listen(tr); let off = 0;
    { const b = makeBrain(); run(tr.sound, tr.secs - 0.1, (f, dt, t) => { const o = b.step(f, dt, t); if (t > z && Math.abs(wrap(o.beatCount + o.beatPhase - tr.beatAt(t))) > 0.12) off += dt; }); }
    row(name, r); hold(`J · ${name}`, tr, r, { build: stab ? 0.3 : 0.35, trust: stab ? 0.5 : 0.2, on: 0.85, made: 2 });
    if (off > 0.4) fail(`J · ${name}`, `the beat is ${s1(off)} s off after the drop`);
  }
}

// ── K · what comes after the music ───────────────────────────────────────────
// The next piece is measured by itself, not by the last one: it may have a kick that is less deep, or none, it may
// be slower and quieter, and it may come at once: that is no break. What people say to one another meanwhile is no
// string of drops. And a source the performer has left out is not heard.
if (want('K')) {
  say('\nK · what comes after the music');
  const Q = 60 / 124, before = track('house', 124, { bars: [8, 0, 0] }), end = before.secs - 0.3;
  const after = (secs, write) => { const b = new Float32Array(Math.ceil((end + secs) * SR)); b.set(before.sound.subarray(0, Math.round(end * SR))); noise = 4711; write(b, end); return b; };
  const hear = (name, sound, change = null) => {
    const b = makeBrain(), audit = makeAudit(`K · ${name}`), r = { kicks: [], drops: [], build: 0, late: 0, on: 1 };
    run(sound, sound.length / SR - 0.1, (f, dt, t) => {
      const o = b.step(change ? change(f, t) : f, dt, t); audit(o, t);
      if (t < end + 0.1) return;
      if (o.kick && o.kickAmp > 0.5) r.kicks.push(t - end); if (o.drop && o.dropEnv > 0.9) r.drops.push(t - end);
      if (o.build >= 0.35) { r.build += dt; r.late = t - end; } r.on = o.on;
    });
    return r;
  };
  const u = () => 0.5 + 0.5 * white(), talk = (b, from, to) => { for (let t = from, d; t < to; ) { for (let k = 0; k < 9 && t < to; k++, t += d + 0.03 + 0.05 * u()) { d = 0.09 + 0.16 * u(); note(b, t, 105 + 50 * u(), d, 0.2 + 0.15 * u(), 1200 + 1500 * u(), { fall: 0.6 }); if (u() < 0.5) hiss(b, t, 0.1, 0.06, 'hp', 4000); } t += 2 + 1.5 * u(); } };
  const tell = (name, r, what) => say(`    ${name.padEnd(44)} ${what}`);
  { const r = hear('talk', after(30, (b, t) => talk(b, t + 2.2, t + 30))); tell('talk', r, `${r.drops.length} drops in 30 s, a build until ${s1(r.late)} s`); if (r.drops.length > 2 || r.late > 15) fail('K · talk', `${r.drops.length} drops in half a minute, a build until ${s1(r.late)} s after the music`); }
  { const s = new Float32Array(30 * SR), b = makeBrain(); let n = 0; noise = 4711; talk(s, 3, 29); run(s, 29.9, (f, dt, t) => { if (b.step(f, dt, t).drop && b.o.dropEnv > 0.9) n++; }); tell('talk, and no music before it', null, `${n} drops in 27 s`); if (n > 2) fail('K · talk, and no music before it', `${n} drops in half a minute`); }
  { const r = hear('applause', after(40, (b, t) => { for (let i = Math.round((t + 0.2) * SR); i < b.length; i++) b[i] = (0.05 + 0.02 * Math.sin(i / 9000)) * white(); })); tell('applause', r, `${r.kicks.length} kicks, ${r.drops.length} drops, a build until ${s1(r.late)} s`); if (r.kicks.length > 6 || r.drops.length || r.late > 20) fail('K · applause', `${r.kicks.length} kicks, ${r.drops.length} drops, a build until ${s1(r.late)} s after the music`); }
  { const r = hear('half a minute of silence, then chords', after(62, (b, t) => { for (let k = 0; k < 7; k++) chord(b, t + 34 + 4 * k, [110, 98, 130, 87][k % 4], 3.9, 0.05); })); tell('half a minute of silence, then chords', r, `${r.kicks.length} kicks, a build for ${s1(r.build)} s`); if (r.kicks.length > 7 || r.build > 0) fail('K · half a minute of silence, then chords', `${r.kicks.length} kicks told, a build for ${s1(r.build)} s`); }
  for (const [name, gap, drum, amp] of [['a kick at 160 Hz', 3, { f0: 320, f1: 160, sweep: 0.012, dur: 0.2 }, 0.6], ['a kick a third as loud', 3, {}, 0.3]]) {
    const n = 32, r = hear(name, after(gap + n * Q + 0.5, (b, t) => { for (let k = 0; k < n; k++) { kick(b, t + gap + k * Q, amp, drum); hiss(b, t + gap + (k + 0.5) * Q, 0.1 * amp, 0.05, 'hp', 8000); } })), K = r.kicks.filter((x) => x > gap), first = K.length ? K[0] - gap : null;
    tell(`three seconds later, ${name}`, r, `${K.length} of ${n} heard, the first after ${s1(first)} s`);
    if (K.length < 0.85 * n || first > 1.2) fail(`K · ${name}`, `${K.length} of its ${n} kicks heard, the first after ${s1(first)} s`);
  }
  // no pause at all: a jump within the piece (by a third of a beat); a slower one with a kick a quarter as loud; the piece itself at a tenth
  const other = (secs, bpm, amp, drum) => piece('another', secs, bpm, (b) => { const K = []; beats(secs, bpm, (t, k, P) => { kick(b, t, amp, drum); K.push(t); hiss(b, t + P / 2, 0.12 * amp, 0.05, 'hp', 8000); if (k % 2) hiss(b, t, 0.4 * amp, 0.1, 'bp', 1800); }); return K; });
  const high = { f0: 320, f1: 160, sweep: 0.012, dur: 0.2 };
  for (const [name, z, by, gain, within, secs = 20] of [['a jump within the piece', track('house', 124, { bars: [16, 0, 0] }), 1 / 3, 1, 12], ['at once, all of it at a tenth', track('house', 124, { bars: [16, 0, 0] }), 0, 0.1, 9],
    ['at once, a slower and quieter piece', other(30, 116, 0.24), 0.3, 1, 11], ['at once, a slower one with a kick at 160 Hz', other(30, 116, 0.6, high), 0.2, 1, 11], ['at once, the same at the same tempo, half a beat off', other(66, 124, 0.6, high), 0.5, 1, 48, 58]]) {
    // (from: where in it we come in)
    const P = 60 / z.bpm, at = (end - LEAD) / Q + by, from = LEAD + (4 + at - Math.floor(at)) * P, sound = after(secs, (b, t) => { const i0 = Math.round(t * SR), j0 = Math.round(from * SR); for (let i = i0; i < b.length; i++) b[i] = gain * (z.sound[j0 + i - i0] || 0); });
    const b = makeBrain(), audit = makeAudit(`K · ${name}`), K = []; let held = null, drops = 0;
    run(sound, end + secs - 0.1, (f, dt, t) => {
      const o = b.step(f, dt, t), x = t - end; audit(o, t);
      if (x < 0) return;
      if (o.kick && o.kickAmp > 0.5) K.push(x); if (o.drop) drops++;
      if (o.beatConf >= 0.5 && Math.abs(o.bpm / z.bpm - 1) < 0.03 && Math.abs(wrap(o.beatCount + o.beatPhase - z.beatAt(x + from))) < 0.12) held ??= x; else held = null;
    });
    const there = z.kicks.map((k) => k - from).filter((k) => k > within && k < secs - 0.3), heard = there.filter((k) => K.some((x) => x > k - 0.03 && x < k + 0.09)).length / there.length;
    tell(name, null, `the beat is held from ${s1(held)} s on; after ${within} s, ${pc(heard)} of the kicks are heard; ${drops} drops`);
    if (held === null || held > within || heard < 0.85 || drops > (by && gain === 1 ? 1 : 0)) fail(`K · ${name}`, `the beat is held from ${s1(held)} s on, ${pc(heard)} of the kicks heard after ${within} s, ${drops} drops`);
  }
  {
    // (left out, the only source there is goes on handing over its wave; its spectrum stands still, and its levels are none)
    const hush = { bands: { bass: 0, mids: 0, highs: 0, total: 0 }, rms: 0, spectrum: null, waveform: null }, full = track('house', 124, { bars: [16, 0, 0] });
    const b = makeBrain(); let K = 0, on = 1;
    run(full.sound, full.secs - 0.1, (f, dt, t) => { let g = f; if (t > 14) { hush.spectrum ??= Uint8Array.from(f.spectrum); hush.waveform = f.waveform; g = hush; } const o = b.step(g, dt, t); if (t > 18) { if (o.kick && o.kickAmp > 0.5) K++; on = o.on; } });
    tell('a source that is left out', null, `${K} kicks from it, on ${on.toFixed(2)}`);
    if (K || on > 0.01) fail('K · a source that is left out', `${K} kicks told, on ${on.toFixed(2)}`);
  }
}


// ── frames without music ─────────────────────────────────────────────────────
// What follows is about single steps, not about music: frames written by hand.
const still = (level = 0, bins = 512) => ({
  bands: { bass: level, mids: level, highs: level, total: level }, beat: { active: false, pulse: 0 }, mids: { active: false, pulse: 0 }, highs: { active: false, pulse: 0 },
  rms: 0.65 * level, spectrum: new Uint8Array(bins).fill(255 * level), waveform: null,
});

// ── F · the 32-band spectrum ─────────────────────────────────────────────────
if (want('F')) {
  // bins 2 … 0.7 n, log-spaced: a single hot bin lights the band it belongs to and nothing two bands away
  let worst = '';
  const sizes = FULL ? [128, 512, 1024, 2048] : [512, 1024];
  for (const n of sizes) {
    const top = 0.7 * n, edge = (i) => 2 * Math.pow(top / 2, i / NSPEC);
    for (const k of [2, 3, 5, 9, 17, 40, 100, 200, 350, 700, 1400].filter((x) => x < top - 1)) {
      const b = makeBrain(), f = still(0.3, n);
      f.spectrum.fill(0); f.spectrum[k] = 255;
      for (let i = 1; i <= 40; i++) b.step(f, 1 / 60, i / 60);
      // (the bins joined by straight lines, each band taking the highest point of its stretch)
      for (let i = 0; i < NSPEC; i++) {
        const lo = edge(i), hi = edge(i + 1), ref = Math.max(0, 1 - (k < lo ? lo - k : k > hi ? k - hi : 0));
        if (Math.abs(b.o.spec[i] - ref) > 0.02) worst = `n = ${n}, bin ${k}: band ${i} (bins ${lo.toFixed(2)} … ${hi.toFixed(2)}) reads ${b.o.spec[i].toFixed(3)}, not ${ref.toFixed(3)}`;
      }
    }
    // flat in, flat out; quick to rise, slow to fall
    const b = makeBrain(), f = still(0.5, n); let t = 0;
    const go = (level, frames) => { f.spectrum.fill(level); for (let i = 0; i < frames; i++) b.step(f, 1 / 60, t += 1 / 60); return b.o.spec[10]; };
    go(128, 60);
    for (let i = 0; i < NSPEC; i++) if (Math.abs(b.o.spec[i] - 128 / 255) > 0.01) worst = `n = ${n}: a flat spectrum reads ${b.o.spec[i].toFixed(3)} in band ${i}`;
    const up = go(255, 3), down = go(0, 3);
    if (!(up > 0.95) || !(down > 0.75 * up)) worst = `n = ${n}: ${up.toFixed(2)} three frames into full, ${down.toFixed(2)} three frames after it`;
  }
  // bytes or levels of 0 … 1: which, is told off the array of each step, and nothing of the other kind is remembered
  {
    const g = { ...still(0.4) }, f = still(0.4), levels = new Float32Array(512), plain = new Array(512).fill(0), A = makeBrain(), L = makeBrain(), T = makeBrain();
    let apart = 0;
    for (let i = 1; i <= 240; i++) {
      for (let j = 0; j < 512; j++) { f.spectrum[j] = 120 + 90 * Math.sin(j / 40 + i / 9); plain[j] = levels[j] = f.spectrum[j] / 255; }
      const a = A.step(f, 1 / 60, i / 60).spec;
      g.spectrum = levels; const b = L.step(g, 1 / 60, i / 60).spec;
      g.spectrum = i & 1 ? plain : f.spectrum; const c = T.step(g, 1 / 60, i / 60).spec;
      for (let j = 0; j < NSPEC; j++) apart = Math.max(apart, Math.abs(b[j] - a[j]), Math.abs(c[j] - a[j]));
    }
    if (apart > 1e-6) worst = `levels of 0 … 1 read differently from the same spectrum in bytes (by up to ${apart.toFixed(4)})`;
  }
  // the same at any frame rate: a square wave, seen at the same instants
  const snaps = [15, 30, 60, 144].map((fps) => {
    const b = makeBrain(), f = still(0.3), s = [];
    for (let i = 1; i <= 6 * fps; i++) { f.spectrum.fill(Math.floor((i - 1) / fps) % 2 ? 40 : 200); b.step(f, 1 / fps, i / fps); if (i % (fps / 3) === 0 && (3 * i / fps) % 3 !== 0) s.push(b.o.spec[12]); }
    return s;
  });
  let d = 0;
  for (const s of snaps) for (let i = 0; i < 12; i++) d = Math.max(d, Math.abs(s[i] - snaps[0][i]));
  if (!(d < 0.02)) worst = `followers differ by ${d.toFixed(3)} between frame rates`;
  if (worst) fail('F · spectrum', worst);
  say(`\nF · the spectrum: a hot bin lights its own band only (n = ${sizes.join(', ')}), flat stays flat, quick to rise and slow to fall, bytes or levels alike, the same at 15 … 144 fps (to ${d.toFixed(4)})`);
}

// ── G · robustness ───────────────────────────────────────────────────────────
if (want('G')) {
  const before = fails.length;
  // what these checks mirror is still what the app does
  const audio = source('audio.js'), core = source('core.js'), page = source('page-init.js');
  for (const [k, { file, line }] of Object.entries(TAPS)) if (!line.test(source(file))) fail('G · the app', `the ${k} analyser is no longer the one mirrored here (${file})`);
  for (const [text, where, what] of [
    [audio, /bassLo:\s*f2b\(20\),\s*bassHi:\s*f2b\(250\),\s*midsLo:\s*f2b\(250\),\s*midsHi:\s*f2b\(4000\),\s*highsLo:\s*f2b\(4000\),\s*highsHi:\s*f2b\(12000\)/, 'the bands'],
    [audio, /let alpha\s*= 0\.30;/, 'the easing of the bands'], [audio, /const v = \(u - 128\) \/ 128;/, 'the rms'], [audio, /frame\.rms = Math\.sqrt\(rmsAcc \/ Math\.max\(1, rmsCount\)\);/, 'the rms'],
    [audio, /src\.analyser\.getByteTimeDomainData\(src\.timeBuf\);[\s\S]*if \(inFilter\) rmsAcc \+= v \* v;[\s\S]*if \(!inFilter\) continue;[\s\S]*src\.analyser\.getByteFrequencyData\(src\.freqBuf\);/, 'a source that is left out'],
    [core, /reactSmoothTau = reactSmoothAmt \* \(0\.15 \+ 0\.45 \* reactSmoothAmt\);/, '"react smooth"'], [page, /stored\.reactSmoothing : 0\.3;/, 'the default of "react smooth"'],
    [core, /const rdt = Math\.min\(\(now - lastReactMs\) \/ 1000, 0\.05\);/, 'the audio step'], [core, /const maxStep = Math\.max\(0\.1, \(gateMs \/ 1000\) \* 1\.5\);/, 'the longest step'], [core, /Math\.min\(FRAME_SLOP_MS, tickMsEma \* 0\.25\)/, 'the frame cap'],
  ]) if (!where.test(text)) fail('G · the app', `${what}: no longer as mirrored here`);

  // garbage in, sane numbers out
  let s = 12345;
  const rnd = () => { s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; };
  const junk = [NaN, undefined, null, -1, 0, 1e-9, 0.3, 1, 7, 1e9, Infinity, -Infinity, '0.5', 'x', '', {}, [], true], pick = () => junk[(rnd() * junk.length) | 0], some = (p) => (rnd() < p ? pick() : rnd());
  const specs = [null, undefined, new Uint8Array(0), new Uint8Array(1), new Uint8Array(3), new Uint8Array(100).fill(200), new Uint8Array(512).fill(255), new Uint8Array(1024), new Uint8Array(4096).fill(90), new Float32Array(32).fill(0.5),
    new Float32Array(64).fill(NaN), [1, 2, 3, NaN, 'x'], 'spectrum', 42, {}, new BigInt64Array(64).fill(5n), [1n, 2n, 3n, 4n], [Symbol('a'), Symbol('b')], [0.5, Symbol('a'), {}, 'x', null, [], 9n, 0.5],
    { length: 8n }, { length: Symbol('n') }, { length: {} }, { length: Infinity }, { length: '64' }];
  const waves = [null, undefined, new Uint8Array(0), new Uint8Array(1), new Uint8Array(5).fill(255), new Uint8Array(1024).fill(128), new Uint8Array(1024).map(() => 255 * rnd()), new Uint8Array(2048).map(() => 118 + 20 * rnd()), new Float32Array(1024).fill(0.3), [1, 2], 'wave', 7, {}];
  {
    const b = makeBrain(), N = FULL ? 60000 : 8000; let bad = null, t = 0;
    for (let i = 0; i < N && !bad; i++) {
      const r = rnd(), hit = () => ({ active: rnd() < 0.1 ? pick() : rnd() < 0.05, pulse: some(0.3) });
      const f = r < 0.02 ? null : r < 0.04 ? {} : { bands: rnd() < 0.05 ? undefined : { bass: some(0.3), mids: some(0.3), highs: some(0.3), total: some(0.3) }, beat: rnd() < 0.05 ? undefined : hit(), mids: hit(), highs: rnd() < 0.05 ? null : hit(), rms: some(0.3), spectrum: specs[(rnd() * specs.length) | 0], waveform: waves[(rnd() * waves.length) | 0] };
      const dt = rnd() < 0.15 ? pick() : rnd() < 0.05 ? rnd() * 3 : 1 / 60;
      t = rnd() < 0.05 ? pick() : rnd() < 0.02 ? t - 5 : (typeof t === 'number' && Number.isFinite(t) ? t : 0) + 1 / 60;
      try { bad = rangeError(b.step(f, dt, t)); } catch (e) { bad = `threw ${e && e.message}`; }
      if (bad) fail('G · garbage', `${bad} (step ${i})`);
    }
    const t0 = performance.now();                              // (a spectrum that claims a billion bins is not walked)
    makeBrain().step({ ...still(0.3), spectrum: { length: 1e9 } }, 1 / 60, 1 / 60);
    if (performance.now() - t0 > 500) fail('G · garbage', 'a spectrum of absurd length was walked');
    // …and after it all, music is heard as if nothing had been
    const tr = track('techno', 136, { bars: [8, 0, 0] }), r = listen(tr, {}, b);
    if (r.held === null || r.held > 9) fail('G · garbage', `music after it is held from ${s1(r.held)} s on`);
  }
  // the step as it is taken (o.dt): the dt given; the clock's where that was cut short or is missing; 1.5 s at the most
  {
    const b = makeBrain(), took = [], f = still();
    b.step(f, 1 / 60, 100);
    for (const [dt, t] of [[1 / 30, 100 + 1 / 30], [0.1, 100.6], [0.1, 110], [7, 110.1], [0.05, 110.15], [-1, 110.2], [NaN, 110.2], [0, 110.2]]) took.push(b.step(f, dt, t).dt);
    const due = [1 / 30, 0.6 - 1 / 30, 1.5, 1.5, 0.05, 0.05, 0, 0];
    if (took.some((v, i) => Math.abs(v - due[i]) > 1e-9)) fail('G · the step', `taken as ${took.map((v) => v.toFixed(4)).join(', ')} s, not ${due.map((v) => v.toFixed(4)).join(', ')}`);
  }
  // the step without the clock, the clock without the step; a run after reset() is the run again; two at once do not mix
  {
    const tr = track('house', 124, { bars: [5, 2, 1] }), other = track('techno', 136, { bars: [8, 0, 0] }), sum = (o) => o.beatCount + o.beatPhase + o.build + o.kickEnv + o.spec[5] + o.energy;
    const A = makeBrain(), T = makeBrain(), D = makeBrain(), X = makeBrain(), first = [], again = []; let off = 0;
    run(tr.sound, 15, (f, dt, t) => {
      const a = sum(A.step(f, dt, t));
      first.push(a); off = Math.max(off, Math.abs(sum(D.step(f, dt)) - a)); T.step(f, undefined, t);
    });
    if (off > 1e-9) fail('G · the step', `without a clock it makes a difference of ${off.toFixed(6)}`);
    if (Math.abs(T.o.bpm - A.o.bpm) > 0.3 || Math.abs(wrap(T.o.beatCount + T.o.beatPhase - A.o.beatCount - A.o.beatPhase)) > 0.05 || Math.abs(T.o.kickCount - A.o.kickCount) > 1) fail('G · the step', `by the clock alone: ${T.o.bpm.toFixed(1)} bpm, ${T.o.kickCount} kicks, for ${A.o.bpm.toFixed(1)} and ${A.o.kickCount}`);
    A.reset();
    const two = []; run(other.sound, 13, (f, dt, t) => two.push([{ ...f, bands: { ...f.bands }, spectrum: f.spectrum.slice(), waveform: f.waveform.slice() }, dt, t]));
    let i = 0;
    run(tr.sound, 15, (f, dt, t) => { again.push(sum(A.step(f, dt, t))); if (i < two.length) X.step(...two[i++]); });
    if (first.some((v, j) => v !== again[j])) fail('G · reset', 'a run after reset(), beside another brain, differs from the first');
    if (Math.abs(X.o.bpm - 136) > 1.5) fail('G · two at once', `the other brain hears ${X.o.bpm.toFixed(1)} bpm`);
  }
  // the loudness is the wave's, whatever the app has done to its number; and without a wave, the number does
  {
    const tr = track('house', 124, { bars: [10, 0, 0] });
    for (const [name, cfg, alter] of [['the rms smoothed twice as hard', { smooth: 0.8 }], ['no wave', { smooth: 0 }, (f) => ({ ...f, waveform: null })], ['a flat wave', { smooth: 0 }, (f) => ({ ...f, waveform: new Uint8Array(1024).fill(128) })]]) {
      const b = makeBrain(), K = [];
      run(tr.sound, 19, (f, dt, t) => { const o = b.step(alter ? alter(f) : f, dt, t); if (o.kick && o.kickAmp > 0.5 && t > SETTLED) K.push(t - o.kicks[0]); }, cfg);
      const played = tr.kicks.filter((k) => k > SETTLED && k < 18.9).length;
      if (Math.abs(K.length - played) > 2) fail('G · the loudness', `${K.length} of ${played} kicks heard with ${name}`);
    }
  }
  say(`\nG · robustness: the app is as mirrored here; garbage of every kind; the step as taken; the clock or the step alone; reset(); two at once; the loudness off the wave or the number — ${fails.length > before ? 'FAIL' : 'ok'}`);
}

// ── H · nothing is made per step ─────────────────────────────────────────────
// (1) is read off the source, every time. (2) to (4) are measured, with --full, in a process of its own (this file
// again, with --alloc-probe): the checks above feed the brain objects of a dozen shapes, after which the engine's
// property reads go generic and box every number they load, which says something about these checks and nothing
// about a brain that is fed field.audio.
if (PROBE) {
  v8.setFlagsFromString('--expose-gc');
  const gc = vm.runInNewContext('gc');
  let gcs = 0;
  const obs = new PerformanceObserver((list) => { gcs += list.getEntries().length; });
  obs.observe({ entryTypes: ['gc'] });
  const brain = makeBrain(), f = still(), ACC = new Float64Array(2);
  f.waveform = new Uint8Array(1024).fill(128);
  // a driver that makes nothing itself: a groove, a pad, silence, by arithmetic only
  const synth = (i, mode) => {
    const t = i / 60, bp = t * 2.1, ph = bp - Math.floor(bp), k = mode === 0 ? Math.exp(-ph * 7) : 0, lv = mode === 2 ? 0 : 1;
    f.bands.bass = lv * Math.min(1, 0.3 + 0.5 * k); f.bands.mids = lv * (0.3 + 0.1 * Math.sin(t)); f.bands.highs = lv * (0.2 + 0.1 * Math.sin(t * 1.7));
    f.bands.total = (f.bands.bass + f.bands.mids + f.bands.highs) / 3; f.rms = 0.8 * f.bands.total;
    for (let j = 0; j < 512; j += 3) f.spectrum[j] = (lv * (150 - j * 0.2 + 80 * k) * (0.8 + 0.2 * Math.sin(t * 3 + j))) | 0;
    const a = lv * (12 + 90 * k);
    for (let j = 0; j < 1024; j++) f.waveform[j] = 128 + ((j & 32) === 0 ? a : -a);
  };
  const spin = (n, i0, mode) => { for (let i = i0; i < i0 + n; i++) { synth(i, mode); const o = brain.step(f, 1 / 60, i / 60); ACC[0] += o.kickEnv; ACC[1] += o.beatPhase; } };
  // One pass is a groove, a pad and silence, from a brain that is reset: the same computation every time, so from the
  // second or third on no branch is new to the optimiser.
  const SEG = 60000, PASS = 3 * SEG;
  const pass = () => { brain.reset(); for (let m = 0; m < 3; m++) spin(SEG, m * SEG, m); };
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
  // every byte allocated while fn runs (collected or not), by the file of the function that allocated it
  const sampled = async (fn) => {
    const session = new inspector.Session();
    session.connect();
    const post = (m, p) => new Promise((res, rej) => session.post(m, p, (e, r) => (e ? rej(e) : res(r))));
    await post('HeapProfiler.startSampling', { samplingInterval: 64, includeObjectsCollectedByMajorGC: true, includeObjectsCollectedByMinorGC: true });
    fn();
    const { profile } = await post('HeapProfiler.stopSampling');
    session.disconnect();
    return (re) => { let n = 0; (function walk(x) { if (re.test(x.callFrame.url || '')) n += x.selfSize; for (const c of x.children || []) walk(c); })(profile.head); return n; };
  };
  // (a pass may still find the engine at work on the code: what is asked is that it comes to one that makes nothing)
  const settled = async (fn, re, n) => { let by, tries = 1; while ((by = await sampled(fn))(re) > 0.05 * n && tries < 8) tries++; return [by, tries]; };
  const mine = (await settled(pass, /fx\/guardian\/(?:brain|util)\.js$/, PASS))[0](/fx\/guardian\/(?:brain|util)\.js$/);
  // the quale's own arrangement: two brains behind its senses, with a slider and the performer moving
  const senses = makeSenses({ mode: ['journey', 'deity'] });
  const field = { params: { mode: 'journey', pace: 1.3, reactivity: 1.2, seed: 7 }, audio: f, dt: 1 / 60, time: 0, pose: { people: [{ confidence: 0.9 }] }, channels: { 'pose.rel.head.x': 0.31, 'pose.rel.head.y': -0.17 } };
  const PASS2 = 60000; let j = 0;
  const pass2 = () => {
    for (let q = 0; q < PASS2; q++, j++) {
      synth(j, Math.floor(3 * q / PASS2));
      field.time = j / 60; field.params.reactivity = 1 + 0.9 * Math.sin(j / 85); field.channels['pose.rel.head.x'] = 0.5 * Math.sin(j / 150);
      const got = senses.take(field);
      ACC[0] += got.o.kickEnv + got.headX; ACC[1] += got.o.energy + got.dt;
    }
  };
  const [by, tries] = await settled(pass2, /fx\/guardian\/brain\.js$/, PASS2);
  process.stdout.write(`ALLOC ${JSON.stringify({ PASS, passes, mine, PASS2, tries, pair: by(/fx\/guardian\/brain\.js$/), own: by(/fx\/guardian\/(?:senses|util)\.js$/), bpm: brain.o.bpm })}\n`);
  process.exit(0);
}
if (want('H')) {
  const before = fails.length;
  const grab = (file, names) => names.map((name) => {
    const src = source(`fx/guardian/${file}`), m = new RegExp(`function ${name}\\(`).exec(src);
    if (!m) { fail('H · allocation', `no function ${name}() in ${file}`); return [name, '']; }
    const from = src.indexOf('{', src.indexOf(')', m.index)); let depth = 0, j = from;
    for (; j < src.length; j++) { if (src[j] === '{') depth++; else if (src[j] === '}' && --depth === 0) break; }
    return [name, src.slice(from + 1, j).replace(/\/\/[^\n]*/g, '').replace(/instanceof Uint8Array/g, '')];
  });
  const FORBID = [[/\bnew\b/, 'new'], [/=>/, 'arrow function'], [/\bfunction\b/, 'nested function'], [/(?:[=(,:?]|return)\s*\[/, 'array literal'], [/(?:[=(,:?]|return)\s*\{/, 'object literal'], [/`/, 'template string'], [/\.\.\./, 'spread / rest'], [/\barguments\b/, 'arguments'],
    [/\.(?:push|pop|shift|slice|map|filter|forEach|reduce|concat|splice|join|split|keys|values|entries|from|of|assign|bind|call|apply|subarray|set|toString|toFixed)\(/, 'allocating method'],
    [/\b(?:Array|Object|String|JSON|Map|Set|Float32Array|Float64Array|Uint8Array|Symbol|Promise|RegExp|Date)\b/, 'constructor / namespace'], [/\btry\b|\bthrow\b/, 'try / throw'], [/\bfor\s*\([^;)]*\bof\b/, 'for-of']];
  const read = (bodies, forbid, calls) => {
    let lines = 0;
    for (const [name, body] of bodies) {
      lines += body.split('\n').length;
      for (const [re, what] of forbid) { const m = re.exec(body); if (m) fail('H · allocation', `${what} in ${name}(): …${body.slice(Math.max(0, m.index - 30), m.index + 30).replace(/\s+/g, ' ')}…`); }
      for (const m of body.matchAll(/([A-Za-z_$][\w$.]*)\s*\(/g)) if (!calls.has(m[1]) && !/^Math\.(exp|log|sin|cos|sqrt|pow|floor|round|ceil|abs|max|min)$|^[\w.]+\.fill$|^(if|for|while|return|typeof)$/.test(m[1])) fail('H · allocation', `call to ${m[1]}() in ${name}()`);
    }
    return lines;
  };
  // the brain: every call made per step is to one of these, or to Math…
  const OURS = ['step', 'run', 'forget', 'remember', 'measure', 'hear', 'score', 'around', 'fold', 'near', 'look'], bodies = grab('brain.js', OURS);
  const lines = read(bodies, [...FORBID, [/\bfor\s*\([^;)]*\bin\b/, 'for-in']], new Set([...OURS, 'num']));
  for (const [name, body] of bodies) {
    // …no number with a fraction travels as an argument of a call between them (it would be boxed whenever the call is not inlined)…
    for (const m of body.matchAll(/\b(run|forget|remember|measure|hear|score|around|fold|near|look)\(([^()]*)\)/g)) for (const arg of m[2].split(',').map((x) => x.trim())) if (!/^(B|S|audio|nb)$/.test(arg)) fail('H · allocation', `argument ${arg} of ${m[1]}() in ${name}() may be a double`);
    // …and num(), the guard for what comes from outside, is only handed what is not a number
    for (const m of body.matchAll(/[^;\n]*\bnum\(/g)) if (!/typeof y === 'number' \? \(.*\) : num\($/.test(m[0]) && !/typeof y === 'string'\) (?:\{ )?in[TR] = num\($/.test(m[0])) fail('H · allocation', `num() may be handed a number in ${name}(): …${m[0].trim().slice(-60)}…`);
  }
  // the senses and what they use: the same, but for the one loop over params they do not know (a name is noted the first time it is seen)
  const more = read([...grab('senses.js', ['take', 'hearing', 'flag']), ...grab('util.js', ['num'])], FORBID, new Set(['num', 'flag', 'ease', 'hearing', 'hear.step', 'alone.step', 'known.has', 'numbers.has', 'numbers.add', 'includes', 'INK.test', 'Number']));
  say(`\nH · allocation: (1) the source of what runs per step in brain.js (${lines} lines), senses.js and util.js (${more}): nothing is made there — ${fails.length > before ? 'FAIL' : 'ok'}`);
  if (FULL) {
    const child = spawnSync(process.execPath, [fileURLToPath(import.meta.url), '--alloc-probe'], { encoding: 'utf8', timeout: 240000 }), line = (child.stdout || '').split('\n').find((x) => x.startsWith('ALLOC '));
    if (!line) fail('H · allocation', `the probe gave no result (${(child.stderr || '').slice(0, 300)})`);
    else {
      const r = JSON.parse(line.slice(6)), tail = r.passes.slice(-3), grow = Math.max(...tail.map((x) => x.grow)), n = tail.reduce((a, x) => a + x.gcs, 0);
      // (one number boxed per step would be 12 bytes or 16; the probe's own timers make some kB a pass)
      if (grow > 0.2 || n > 0) fail('H · allocation', `the heap grew by ${grow.toFixed(3)} bytes a step, with ${n} collections, in steady state`);
      if (r.mine / r.PASS > 0.05) fail('H · allocation', `${r.mine} bytes made by the brain in ${r.PASS} steps`);
      if (r.pair / r.PASS2 > 0.05) fail('H · allocation', `${r.pair} bytes made by the two brains of the senses in ${r.PASS2} frames`);
      if (Math.abs(r.bpm - 126) > 1 && Math.abs(r.bpm - 80) > 1) fail('H · allocation', `the probe's groove was heard at ${r.bpm.toFixed(1)} bpm`);
      say(`    (2) ${r.passes.length} passes of ${r.PASS} steps (a groove, a pad, silence): collections ${r.passes.map((x) => x.gcs).join(', ')} (the first are the engine warming up); growth over the last three ≤ ${Math.max(0, grow).toFixed(4)} bytes a step`);
      say(`    (3) every object made in one more pass, collected ones included: ${r.mine} bytes by the brain`);
      say(`    (4) through the senses (two brains, a slider and the performer moving), ${r.PASS2} frames: ${r.pair} bytes by the brains (from pass ${r.tries} on), ${(r.own / r.PASS2).toFixed(1)} a frame by the senses themselves (numbers boxed where the engine does not fold num() into its caller; not held to anything)`);
    }
  }
}

// ── I · what the picture hears ───────────────────────────────────────────────
// The two brains of senses.js and the `reactivity` slider, behind the same analyser: the levels the worlds are drawn
// with at a quiet input and a hot one, the beat through a break, the ends of the slider, sound that is barely there.
function picture(sound, secs, onFrame, { params = {}, off = false, ...cfg } = {}) {
  const senses = makeSenses(), field = { params, audio: null, dt: 0, time: 0 };
  const see = (f, dt, t) => { field.audio = off ? null : f; field.dt = dt; field.time = t; onFrame(senses.take(field).o, senses, t, dt); };
  if (typeof sound === 'function') for (let i = 1; i <= 60 * secs; i++) see(sound(i / 60), 1 / 60, i / 60); else run(sound, secs, see, cfg);
}
if (want('I')) {
  say('\nI · what the picture hears');
  const LEVELS = ['energy', 'bass', 'mids', 'highs', 'kickEnv'];
  // one song at three gains: once it is known how loud its groove is, that is drawn as lively from a quiet input as from a
  // hot one, the break stands below it, the beat is trusted all through it, and the drop is heard
  {
    const by = [];
    for (const gain of FULL ? [0.1, 0.25, 0.5, 1, 1.5] : [0.1, 1]) {
      const tr = track('house', 124, { bars: [16, 8, 6], gain }), where = `I · a song at ×${gain}`, D = [];
      let g = 0, gn = 0, br = 0, bn = 0, raw = 0, trust = 1, top = 0;
      picture(tr.sound, tr.secs - 0.1, (o, senses, t) => {
        if (t > 16 && t < tr.away[0]) { g += o.energy; raw += senses.hear.energy; gn++; }
        if (t > tr.away[0] + 2 && t < tr.away[1]) { br += o.energy; bn++; trust = Math.min(trust, o.beatConf); }
        if (o.drop) D.push(t);
        for (const k of LEVELS) if (!(o[k] <= top)) top = o[k];
        const bad = rangeError(senses.hear); if (bad) fail(where, bad);
      });
      g /= gn; br /= bn; raw /= gn; by.push([gain, g, raw]);
      say(`    ×${String(gain).padEnd(4)} energy in the groove ${g.toFixed(3)} (as heard: ${raw.toFixed(3)}), in the break ${br.toFixed(3)}; trust there ≥ ${trust.toFixed(2)}; drops ${D.map(s1).join(' ')}`);
      if (!(br < 0.9 * g)) fail(where, `the break (${br.toFixed(3)}) does not stand below the groove (${g.toFixed(3)})`);
      if (!(trust >= 0.5)) fail(where, `the beat was let go in the break (${trust.toFixed(2)})`);
      if (!(top <= 1)) fail(where, `a level reached ${top}`);
      if (D.length !== 1 || Math.abs(D[0] - tr.drops[0] - 0.03) > 0.1) fail(where, `drops at ${D.map((x) => x.toFixed(2)).join(', ') || 'none'}, played at ${tr.drops[0].toFixed(2)}`);
    }
    const G = by.map((x) => x[1]), R = by.map((x) => x[2]);
    if (Math.max(...G) > 1.12 * Math.min(...G)) fail('I · the gain', `the groove is drawn at ${G.map((x) => x.toFixed(3)).join(' / ')} from inputs of ×${by.map((x) => x[0]).join(' / ')}`);
    if (!(Math.max(...R) > 1.3 * Math.min(...R))) fail('I · the gain', `the inputs did not differ (${R.map((x) => x.toFixed(3)).join(' / ')})`);
  }
  // the ends of the slider: at 0 the picture is, number for number, that of the audio off, while the ears go on hearing;
  // at 2 a hot input still stays inside 0 … 1
  {
    const tr = track('techno', 136, { bars: [8, 4, 4], gain: 1.5 }), SAME = ['on', 'energy', 'bass', 'mids', 'highs', 'kickEnv', 'beatConf', 'build', 'drop', 'dropEnv', 'calm'], all = (o) => [...SAME.map((k) => o[k]), ...o.spec, ...o.kicks, ...o.kickAmps], ref = [];
    let n = 0, differs = '', heard = null, top = 0;
    picture(tr.sound, 26, (o) => { ref.push(all(o)); }, { off: true });
    picture(tr.sound, 26, (o, senses) => { const a = all(o), r = ref[n++], i = a.findIndex((v, j) => v !== r[j]); if (i >= 0) differs ||= `frame ${n}: ${SAME[i] || 'the spectrum or the kicks'} is ${a[i]}, not ${r[i]}`; if (o.period !== senses.hear.period || o.beatCount !== senses.hear.beatCount) differs ||= `frame ${n}: the grid is not the listening brain's`; heard = senses.hear; }, { params: { reactivity: 0 } });
    if (differs) fail('I · reactivity 0', `not the picture of the audio off (${differs})`);
    if (Math.abs(heard.bpm - 136) > 1.5 || heard.on < 0.999) fail('I · reactivity 0', `the ears stopped hearing (${heard.bpm.toFixed(1)} bpm, on ${heard.on.toFixed(2)})`);
    picture(tr.sound, 26, (o) => { for (const k of LEVELS) if (!(o[k] <= top)) top = o[k]; for (const v of o.spec) if (!(v <= top)) top = v; }, { params: { reactivity: 2 } });
    if (!(top <= 1 && top > 0.9)) fail('I · reactivity 2', `a hot input reaches ${top}`);
    say(`    reactivity 0: ${n} frames, every number that of the audio off, while the ears hear ${heard.bpm.toFixed(1)} bpm; reactivity 2: ${top.toFixed(3)} at the most`);
  }
  // sound that is barely there is no picture by itself: the idle clock makes up the rest, and nothing steps at the ears' gate
  {
    const at = (L) => {
      const f = still(L), r = { L, energy: 0, on: 0, waves: 0, heard: 0 }; let n = 0, newest = 30;
      picture(() => f, 50, (o, senses, t) => { if (o.kicks[0] < newest) r.waves++; newest = o.kicks[0]; if (t > 20) { r.energy += o.energy; r.on += o.on; n++; r.heard = senses.hear.on; } }, { off: !(L > 0) });
      r.energy /= n; r.on /= n; return r;
    };
    const off = at(0), under = at(0.012), over = at(0.02), rest = (FULL ? [0.05, 0.09, 0.2] : [0.2]).map(at);
    if (under.heard !== 0 || over.heard < 0.999) fail('I · faint sound', `the ears' gate is not between an rms of 0.008 and 0.013 (on ${under.heard}, ${over.heard})`);
    if (Math.abs(over.energy - under.energy) > 0.25 * off.energy || Math.abs(over.waves - under.waves) > 2) fail('I · faint sound', `the picture steps at the ears' gate (energy ${under.energy.toFixed(3)}, ${over.energy.toFixed(3)}; ${under.waves}, ${over.waves} waves)`);
    let less = 0;
    for (const r of [over, ...rest]) {
      const share = Math.min(1, r.L / off.energy);
      if (Math.abs(r.on - share) > 0.12 || !(r.on > less) || !(r.energy > 0.7 * off.energy)) fail('I · faint sound', `at a level of ${r.L} the picture is ${r.on.toFixed(2)} what was heard, for ${share.toFixed(2)}, with an energy of ${r.energy.toFixed(3)} (audio off: ${off.energy.toFixed(3)})`);
      less = r.on;
    }
    if (!(less > 0.999)) fail('I · faint sound', `a source as loud as the idle clock does not have the picture to itself (${less.toFixed(2)})`);
    say(`    faint sound: energy ${off.energy.toFixed(3)} with the audio off, ${under.energy.toFixed(3)} just under the ears' gate, ${over.energy.toFixed(3)} just over it; the picture is its own from a level of ${rest[rest.length - 1].L} on`);
  }
  // what a groove taught about its source is kept for half a minute after its last kick, then let go
  {
    const tr = track('house', 124, { bars: [16, 0, 0] }), end = tr.secs - 0.3, g = { taught: 0, early: 0, kept: 0, late: 0 };
    const sound = new Float32Array(Math.ceil((end + 150) * SR));
    sound.set(tr.sound); for (let i = Math.round(end * SR); i < sound.length; i++) sound[i] += 0.05 * Math.sin(TAU * 180 * i / SR) + 0.03 * Math.sin(TAU * 911 * i / SR);
    picture(sound, end + 149, (o, senses, t) => { if (t <= end) g.taught = senses.gain; if (t <= end + 15) g.early = senses.gain; if (t <= end + 30) g.kept = senses.gain; g.late = senses.gain; });
    say(`    a hot groove, then a pad: levels are taken at ×${g.taught.toFixed(2)} at the last kick, ×${g.early.toFixed(2)} 15 s after it, ×${g.kept.toFixed(2)} after 30 s, ×${g.late.toFixed(2)} after 150 s`);
    if (!(g.taught < 0.85) || Math.abs(g.kept / g.early - 1) > 0.06 || !(g.kept < 0.87) || Math.abs(g.late - 1) > 0.06) fail('I · the gain', `what the groove taught: ×${g.taught.toFixed(2)}, then ×${g.early.toFixed(2)}, ×${g.kept.toFixed(2)}, ×${g.late.toFixed(2)}`);
  }
}

// ── verdict ──────────────────────────────────────────────────────────────────
if (fails.length) {
  console.log(`check-qualia-guardian-ears: ${fails.length} check(s) FAILED`);
  for (const x of VERBOSE ? fails : fails.slice(0, 40)) console.log('  ✗ ' + x);
  if (!VERBOSE && fails.length > 40) console.log(`  … and ${fails.length - 40} more (-v for all)`);
  process.exit(1);
}
say(`\n${audited} runs audited step by step`);
console.log(ONLY.length ? `check-qualia-guardian-ears: section(s) ${ONLY.join(', ')} good (a partial run)` : 'check-qualia-guardian-ears: all good');
