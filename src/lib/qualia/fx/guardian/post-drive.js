// Guardian — what everything round the figure is driven by: the kaleidoscope
// opening and closing, the relief turning in depth, the rings a kick sends out,
// the lens that breathes (./post.js draws those), the mandala's own slow life,
// and the way the whole picture gives, as if it lay under water (each world
// draws those two itself: see ./kit.js). This is the part that remembers and
// eases; the shaders only draw what they are handed. Pure (no GL, no DOM) and
// allocation-free per step, so it can be checked in node.

import { PETALS, PETAL_RINGS } from './kit.js';
import { clamp, ease, smooth, rng } from './util.js';

const TAU = Math.PI * 2;
// A level, 0..1 (anything that is no number: 0).
const unit = (v) => (v > 0 ? (v < 1 ? v : 1) : 0);
const STEP_MAX = 2;            // s: the longest frame there is; anything else is no time at all

/** The mirror counts a kaleidoscope can be asked for. */
export const MIRRORS = [2, 3, 4, 6, 8];
/** …or, asked for in place of a count: the kaleidoscope is left to itself, and keeps time with the music. */
export const AUTO = -1;

const OPEN_SEC = 3.0;          // the kaleidoscope opens over this long…
const CLOSE_SEC = 2.0;         // …and closes over this

// Left to itself it is closed for a few phrases and open for a couple, a drop
// throws it open, and the build before a drop shuts it: the figure stands
// alone while the tension climbs, and the frame fills when it breaks. (The
// ears count phrases with the sound off too, on a clock of their own.)
const SHOW_COUNTS = [6, 4, 8, 3];   // the counts it opens with (a plain mirror, 2, is left to the performer)
const SHOW_REST = [3, 5];           // phrases it stays closed: from .. to
const SHOW_STAY = [2, 3];           // phrases it stays open
const OWN_PHRASE = 9.0;             // seconds: a phrase of its own, while the ears count none
const DROP_SEC = 1.2;               // a drop throws it open over this long
const BUILD_SHUTS = 0.6;            // a build past this shuts it

/** Rings in flight at once: the last four kicks, and the tide. */
export const RINGS = 5;
const RING_PUSH = 0.045;       // how far a ring moves the picture where it is strongest (screen units, at trip 1)
const RING_SPEED = 1.5;        // screen units a second
const RING_WIDTH = 0.22;
const RING_LIFE = 1.4;         // seconds a ring lasts
const HANDOVER = 0.09;         // the oldest of the four bows out within this long of a new kick, so it has gone
                               // before a fifth can take its place (kicks come no closer than 0.14 s: see ./brain.js)
const TIDE_SEC = 4.6;          // with no music the picture keeps a tide of its own: one slow soft ring this often
const TIDE_SPEED = 0.5;
const TIDE_WIDTH = 0.34;
const TIDE_PUSH = 0.5;         // against a kick's ring

const GROUND_DRIFT = 0.12;     // the mandala's rings travel outward: rings a second in a quiet passage…
const GROUND_SURGE = 3.0;      // …and this many times faster on full bass
const GROUND_TURN = 0.3;       // …and the whole turns: petals a second

const MELT = 0.034;            // how far the worlds give at trip 1, world units…
const MELT_BASS = 0.5;         // …how much further on full bass (a fraction of that)…
const MELT_BUILD = 0.8;        // …and at the top of a build
const MELT_RATE = 0.45;        // their waves run this fast, radians a second, in a quiet passage…
const MELT_SURGE = 2.6;        // …and this many times faster on full bass

const TURN = 0.085;            // how far the relief turns at trip 1: the screen units aside that a thing one unit high is seen
const LEAN = 3.2;              // …and how far the lights move over against it (their direction's sideways part, for each unit of that)
const TURN_SEEN = 0.6;         // how much of that turning is the performer's, while they are seen
const POP = 0.03, POP_BASS = 0.05, POP_KICK = 0.08;     // …and how far it comes out toward us: always, on full bass, on a kick
const TURN_BACK = 0.8;         // after a dive it takes this up again (1 / seconds)

const LENS = 0.10;             // the lens at trip 1: how much it swells and pinches the figure's middle as it breathes…
const LENS_BASS = 0.12;        // …and how much the bass leans on it
const FRINGE = 0.012;          // colour fringing at trip 1: how far apart red and blue are pulled at the frame's corners (uv)…
                               // (it goes with the square of trip: a little of it already costs the corners their fine work)
const FRINGE_KICK = 0.5;       // …and how much further on a kick (a fraction of that)
const FRINGE_FOLDED = 0.55;    // …and how much of it is left with the kaleidoscope open (the copies out in the
                               // corners are small: pulled far apart they turn to noise)

// How hard a ring pushes, by where it is: nothing while it is still inside the
// face, everything as it crosses the figure's edge, fading on its way out. So
// a ring is born at nothing (no pop on the kick) and the face stays readable.
function ringEnv(rho, reach) {
  const fr = Math.min(reach, 1);
  return smooth(0.10 * fr, 0.75 * fr, rho) * Math.exp(-Math.max(0, rho - 0.75 * fr) / 1.1);
}

/**
 * Where the mirrors meet, for a kaleidoscope of n mirrors that is `open` (0
 * closed .. 1 open) round a figure anchored at (ax, ay). The wedge they leave
 * untouched points up from that point (half-angle PI / 2n), and they come in
 * from below: over the first half of `open` the point climbs from far under
 * the frame, where that wedge still holds every corner of the picture, to the
 * frame's bottom edge, so the two nearest seams sweep in along the edge at a
 * steady pace and meet under the figure; over the second half it rises to the
 * anchor.
 * out: [x, y, half the wedge]
 */
export function foldApex(open, n, ax, ay, aspect, out) {
  const half = Math.PI / (2 * n);
  const m = clamp(open, 0, 1);
  const below = 1.08 * (aspect + Math.abs(ax)) / Math.tan(half) + 0.03;
  out[0] = ax;
  out[1] = m < 0.5 ? -1 - below * (1 - 2 * m) : -1 + (ay + 1) * (2 * m - 1);
  out[2] = half;
  return out;
}

export function makePostDrive() {
  const o = {
    mirrors: 0,                              // 0..1 how far the kaleidoscope is open (0: closed, nothing is folded)
    mirrorN: MIRRORS[1],                     // how many mirrors it has; that only ever changes while it is closed
    rings: new Float32Array(3 * RINGS),      // each ring: radius, push (screen units), 1 / width
    lens: 0,                                 // + swells the figure's middle, - pinches it (a fraction)
    fringe: 0,                               // colour fringing: how far apart red and blue are pulled at the corners (uv)
    waves: new Float32Array(RINGS * 3),      // the same rings as light: strength 0..1, whether or not they move anything
    melt: new Float32Array(2),               // how far the worlds give (world units), and where the waves of it stand (radians, 0..TAU)
    turn: new Float32Array(3),               // how the relief is turned: how far a thing one unit high is seen aside (screen units), and
                                             // how much further out from the anchor (a fraction)
    lean: new Float32Array(2),               // …and the lights with it (what is added to their direction, sideways)
    ground: new Float32Array(2),             // the mandala: how far its rings have travelled outward (in rings, 0..PETAL_RINGS)
                                             // and turned (in petals, 0..PETALS)
  };
  let phase = 0;                             // the kaleidoscope, 0 closed .. 1 open, at a steady pace
  let quick = false;                         // it was thrown open by a drop
  // left to itself:
  let showOn = false, showN = 0;             // it is, and the count it wants now (0: closed)
  let left = 0;                              // phrases left in that state
  let heard = 0;                             // phrases since it was left to itself
  let lastPhrase = NaN, lastDrops = NaN, own = 0;
  let broken = false;                        // the build there is has had its drop: its level is only on its way down
  let seed = null, rand = rng(1), turn = 0;
  let tide = 0;                              // the tide's clock, 0..1 of TIDE_SEC
  let breathA = 0, breathB = 0;              // the lens's two breaths, as phases
  let give = 0;                              // how far the worlds give, on its way there
  let swayA = 0, swayB = 0, leanX = 0, leanY = 0, pop = 0;       // the relief's own turning, as phases; the performer's; how far it comes out
  let stands = 0;                            // 1 at rest, 0 in a dive: there the relief lies flat

  const between = (range) => range[0] + Math.floor(rand() * (range[1] - range[0] + 1));
  // (never the count it had last time)
  const nextCount = () => SHOW_COUNTS[turn = (turn + 1 + Math.floor(rand() * (SHOW_COUNTS.length - 1))) % SHOW_COUNTS.length];

  // The count the kaleidoscope wants when it is left to itself (0: closed).
  function show(dt, inp) {
    const sd = Number.isFinite(inp.seed) ? inp.seed : 0;
    if (sd !== seed) { seed = sd; rand = rng(sd * 31 + 5); turn = Math.floor(rand() * SHOW_COUNTS.length); showOn = false; }
    if (!showOn) { showOn = true; showN = 0; left = between(SHOW_REST); heard = 0; lastPhrase = NaN; lastDrops = NaN; own = 0; }
    // a phrase has gone by: by the ears' count, or by a clock of its own while they give none
    let phrases = 0;
    if (Number.isFinite(inp.phrase)) {
      if (inp.phrase !== lastPhrase && lastPhrase === lastPhrase) phrases = 1;
      lastPhrase = inp.phrase; own = 0;
    } else {
      lastPhrase = NaN;
      own += dt;
      if (own >= OWN_PHRASE) { own %= OWN_PHRASE; phrases = 1; }
    }
    heard += phrases;
    const drops = Number.isFinite(inp.drops) ? inp.drops : NaN;
    const dropped = drops !== lastDrops && drops === drops && lastDrops === lastDrops;
    lastDrops = drops;
    const tense = inp.build > BUILD_SHUTS;           // (a build that is no number is no build)
    if (dropped) broken = tense;
    else if (!tense) broken = false;

    if (dropped && heard > 0) {
      // a drop throws it open: with the count it has, if it had not closed
      // all the way (another count would have to wait for that). The phrase
      // the drop falls in does not count toward its stay.
      if (!showN) { showN = phase > 0 ? o.mirrorN : nextCount(); quick = true; left = between(SHOW_STAY) + 1; }
      else left = Math.max(left, SHOW_STAY[0] + 1);
    } else if (tense && !broken) {
      // …and the build before it shuts it, and keeps it shut
      if (showN) { showN = 0; left = between(SHOW_REST); }
    } else if (phrases) {
      left -= phrases;
      if (left <= 0) {
        if (showN) { showN = 0; left = between(SHOW_REST); }
        else { showN = nextCount(); left = between(SHOW_STAY); }
      }
    }
    return showN;
  }

  /**
   * Advance one frame.
   * inp: { mirrors (the count asked for, or AUTO; 0 or anything else: none), trip 0..1,
   *        kicks (seconds since each of the last four), on 0..1 (music is playing),
   *        bass 0..1, kick 0..1 (the last kick's envelope), reach (the figure's radius on screen),
   *        dive 0..1 (how far into a dive), leanX, leanY -1..1 (where the performer has moved to, y up; 0 while none is seen),
   *        and for AUTO: phrase (the ears' count of phrases), drops (their count of drops),
   *        build 0..1, seed (its order of counts and rests is drawn from it) }
   * Whatever is handed in, what comes out are numbers, and nothing kept from
   * one frame to the next is spoilt by a bad one.
   */
  function step(dt, inp) {
    if (!(dt > 0 && dt <= STEP_MAX)) dt = 0;
    const on = unit(inp.on), bass = unit(inp.bass);
    const reach = inp.reach > 0 && inp.reach < 100 ? inp.reach : 1;
    // ── the kaleidoscope ──
    // The count can only change while it is closed: asked for another while
    // open, it closes, changes, and opens again.
    let want;
    if (inp.mirrors === AUTO) want = show(dt, inp);
    else { want = MIRRORS.includes(inp.mirrors) ? inp.mirrors : 0; showOn = false; quick = false; }
    if (phase === 0 && want) o.mirrorN = want;
    const opening = want === o.mirrorN;
    phase = clamp(phase + (opening ? dt / (quick ? DROP_SEC : OPEN_SEC) : -dt / CLOSE_SEC), 0, 1);
    if (!opening || phase === 1) quick = false;
    o.mirrors = phase * phase * (3 - 2 * phase);

    // ── rings ──
    // A band of displacement leaves the anchor on each kick: a function of the
    // kicks' ages alone, so nothing here remembers a ring.
    // (below a whisper trip is none: a slider that eases toward 0 never quite
    // arrives, and none has to mean that nothing is left to draw)
    const trip = inp.trip > 0.004 ? Math.min(inp.trip, 1) : 0;
    const r = o.rings, w = o.waves;
    const newest = inp.kicks[0] >= 0 ? inp.kicks[0] : RING_LIFE;
    for (let i = 0; i < 4; i++) {
      const age = inp.kicks[i] >= 0 && inp.kicks[i] < RING_LIFE ? inp.kicks[i] : RING_LIFE;     // (past its life, or no age at all: gone)
      const rho = RING_SPEED * age - RING_WIDTH;
      let force = age < RING_LIFE ? on * ringEnv(rho, reach) * (1 - smooth(0.9, RING_LIFE, age)) : 0;
      if (i === 3) force *= 1 - smooth(0, HANDOVER, newest);
      r[i * 3] = w[i * 3] = rho; r[i * 3 + 1] = RING_PUSH * trip * force; w[i * 3 + 1] = force; r[i * 3 + 2] = w[i * 3 + 2] = 1 / RING_WIDTH;
    }
    tide = (tide + dt / TIDE_SEC) % 1;
    {
      const rho = TIDE_SPEED * tide * TIDE_SEC - TIDE_WIDTH;
      const idle = 1 - on;
      const force = TIDE_PUSH * idle * idle * ringEnv(rho, reach) * (1 - smooth(0.7, 1, tide));
      r[12] = w[12] = rho; r[13] = RING_PUSH * trip * force; w[13] = force; r[14] = w[14] = 1 / TIDE_WIDTH;
    }

    // ── the mandala ──
    // It is part of its world, so a dive carries it along by itself. All that
    // moves it here is its own slow life: its rings travelling outward, the
    // faster for the bass, and turning.
    const g = o.ground;
    g[0] = (g[0] + GROUND_DRIFT * (1 + (GROUND_SURGE - 1) * bass) * dt) % PETAL_RINGS;
    g[1] = (g[1] + GROUND_TURN * dt) % PETALS;

    // ── the worlds give ──
    // They swim and swell in slow waves, further and faster on the bass and as
    // a build climbs. (Eased, whatever the music does: matter has inertia.)
    give += (trip * MELT * (1 + MELT_BASS * bass + MELT_BUILD * unit(inp.build)) - give) * ease(dt, 2);
    o.melt[0] = give > 1e-4 ? give : 0;
    o.melt[1] = (o.melt[1] + MELT_RATE * (1 + (MELT_SURGE - 1) * bass) * dt) % TAU;

    // ── the relief turns ──
    // Slowly, on a path of its own, and with the performer; and it comes out
    // toward us on the beat. A dive falls through flat worlds, straight down.
    swayA = (swayA + dt / 13.7) % 1;
    swayB = (swayB + dt / 9.1) % 1;
    const lean = (v) => (v > -1 ? (v < 1 ? v : 1) : v <= -1 ? -1 : 0);
    const lx = lean(inp.leanX), ly = lean(inp.leanY), kl = ease(dt, 3);
    leanX += (lx - leanX) * kl; leanY += (ly - leanY) * kl;
    pop += (POP + POP_BASS * bass + POP_KICK * unit(inp.kick) - pop) * ease(dt, 14);
    const flat = 1 - smooth(0, 0.25, unit(inp.dive));
    stands = Math.min(flat, stands + (1 - stands) * ease(dt, TURN_BACK));
    const by = trip * stands, seen = Math.min(1, Math.hypot(leanX, leanY) * 2);
    o.turn[0] = by * TURN * ((1 - TURN_SEEN * seen) * (0.75 * Math.sin(TAU * swayA) + 0.25 * Math.sin(TAU * swayB)) + leanX);
    o.turn[1] = by * TURN * ((1 - TURN_SEEN * seen) * (0.55 * Math.cos(TAU * swayB) + 0.25 * Math.sin(TAU * swayA + 1.0)) + leanY);
    o.turn[2] = by * pop;
    o.lean[0] = LEAN * o.turn[0]; o.lean[1] = LEAN * o.turn[1];

    // ── the lens, the fringing ──
    breathA = (breathA + dt / 7.3) % 1;
    breathB = (breathB + dt / 11.9) % 1;
    const breath = 0.6 * Math.sin(TAU * breathA) + 0.4 * Math.sin(TAU * breathB + 1.3);
    o.lens = trip * (LENS * breath + LENS_BASS * (bass - 0.3));
    o.fringe = FRINGE * trip * trip * (1 + FRINGE_KICK * unit(inp.kick)) * (1 - (1 - FRINGE_FOLDED) * o.mirrors);
    return o;
  }

  return { o, step };
}
